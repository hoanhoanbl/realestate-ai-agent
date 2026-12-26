import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { of } from 'rxjs';
import type { AuthUser } from '../auth/auth.types';
import { Contract } from '../contracts/entities/contract.entity';
import { DeliveryAction } from '../delivery/delivery-action.entity';
import { DeliveryActionsService } from '../delivery/delivery-actions.service';
import { Feedback } from '../feedback/entities/feedback.entity';
import { FeedbackWork, FeedbackWorkAlert, FeedbackWorkHistory } from '../feedback/feedback-work.entity';
import { FOLLOWUP_SELECTOR_SQL } from '../followups/followup-sql';
import { FollowupTask } from '../followups/followup-task.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Lead } from '../leads/entities/lead.entity';
import { LeadIntakeService } from '../leads/lead-intake.service';
import { LeadsService } from '../leads/leads.service';
import { Property } from '../properties/entities/property.entity';
import { User } from '../users/entities/user.entity';
import { ViewingRescheduleTask } from './entities/viewing-reschedule-task.entity';
import { Viewing } from './entities/viewing.entity';
import { signStaffLink } from './staff-link';
import { ViewingsService } from './viewings.service';

// Vòng đời một buổi xem: duyệt không phụ thuộc thư, đặt hộ, huỷ, đổi giờ, điểm danh. Chỉ chạy trên PostgreSQL tạm.
const url = process.env.FE33_TEST_DATABASE_URL;
const HOUR = 3600000;
const MIN = 60000;

(url ? describe : describe.skip)('Lịch xem: chốt lịch, đặt hộ, huỷ, đổi giờ (PostgreSQL thật)', () => {
  const schema = 'visit_flow';
  let db: DataSource;
  let leads: LeadsService;
  let viewings: ViewingsService;
  let delivery: DeliveryActionsService;
  let manager: AuthUser;
  let an: AuthUser;
  let binh: AuthUser;
  let house: Property;
  let villa: Property;
  let seq = 0;
  let previousSecret: string | undefined;
  const n8n = { callWebhook: jest.fn(), notifyStaff: jest.fn(), notifyCustomer: jest.fn() };

  beforeAll(async () => {
    const target = new URL(url!);
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '55433' || target.pathname !== '/fe33_test')
      throw new Error('Chỉ dùng DB tạm localhost:55433/fe33_test');
    db = new DataSource({
      type: 'postgres', url, schema, synchronize: false, extra: { options: `-c search_path=${schema}` },
      entities: [Lead, LeadEvent, User, Property, Viewing, ViewingRescheduleTask, Contract, DeliveryAction, FollowupTask, Feedback, FeedbackWork, FeedbackWorkHistory, FeedbackWorkAlert],
    });
    await db.initialize();
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema};`);
    await db.synchronize();
    delivery = new DeliveryActionsService(db);
    leads = new LeadsService(db.getRepository(Lead), db.getRepository(LeadEvent), db.getRepository(Viewing), db.getRepository(Property), n8n as any);
    viewings = new ViewingsService(
      db.getRepository(Viewing), db.getRepository(Lead), db.getRepository(Property), { post: () => of({}) } as any,
      leads, n8n as any, new LeadIntakeService(db.getRepository(Lead)), delivery,
    );
    previousSecret = process.env.WEBHOOK_SECRET;
    process.env.WEBHOOK_SECRET = 'visit-flow-local-test';
  });
  afterAll(async () => {
    if (previousSecret === undefined) delete process.env.WEBHOOK_SECRET;
    else process.env.WEBHOOK_SECRET = previousSecret;
    if (db?.isInitialized) {
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await db.destroy();
    }
  });
  beforeEach(async () => {
    n8n.callWebhook.mockReset().mockResolvedValue(undefined);
    n8n.notifyStaff.mockReset().mockResolvedValue(true);
    n8n.notifyCustomer.mockReset().mockResolvedValue(true);
    await db.query('TRUNCATE leads, lead_events, users, properties, viewings, viewing_reschedule_tasks, contracts, delivery_actions, followup_tasks RESTART IDENTITY CASCADE');
    const user = async (name: string, role: 'SALE' | 'MANAGER'): Promise<AuthUser> => {
      const u = await db.getRepository(User).save({ name, email: `u${name.length}-${role}-${++seq}@example.test`, role, passwordHash: 'x' });
      return { id: u.id, name: u.name, email: u.email, role };
    };
    manager = await user('Quản lý', 'MANAGER');
    an = await user('An', 'SALE');
    binh = await user('Bình', 'SALE');
    const property = (name: string) => db.getRepository(Property).save({ name, address: 'Đà Nẵng', price: 3000000000, area: 50, type: 'HOUSE', status: 'AVAILABLE' });
    house = await property('Sơn Trà');
    villa = await property('Hải Châu');
  });

  // Giờ trong khung 08:00–19:00 giờ Việt Nam: 10:00 sau `days` ngày nữa
  const slot = (days: number, hour = 10, minute = 0) => {
    const d = new Date(Date.now() + 7 * HOUR + days * 24 * HOUR);
    d.setUTCHours(hour, minute, 0, 0);
    return new Date(d.getTime() - 7 * HOUR);
  };
  async function customer(patch: Partial<Lead> = {}) {
    seq++;
    return db.getRepository(Lead).save({
      name: `Khách ${seq}`, phone: `093${String(seq).padStart(7, '0')}`, email: `k${seq}@example.test`, source: 'direct',
      status: 'CONSULTING', automationStatus: 'COMPLETED', assignedUserId: an.id, assignedAt: new Date(), ...patch,
    });
  }
  async function booked(patch: Partial<Lead> = {}, view: Partial<Viewing> = {}) {
    const lead = await customer({ status: 'NEW', ...patch });
    const viewing = await db.getRepository(Viewing).save({
      leadId: lead.id, propertyId: house.id, viewingTime: slot(3), status: 'NEW', manageToken: `tok-${seq}`, ...view,
    });
    return { lead, viewing };
  }
  const leadOf = (id: number) => db.getRepository(Lead).findOneByOrFail({ id });
  const viewingOf = (id: number) => db.getRepository(Viewing).findOneByOrFail({ id });
  const events = (leadId: number, type: string) => db.getRepository(LeadEvent).find({ where: { leadId, type }, order: { id: 'ASC' } });
  const linkFor = async (viewingId: number) => (await viewings.issueStaffLinks(viewingId)).approveUrl.split('/duyet/')[1];

  describe('duyệt lịch không phụ thuộc thư', () => {
    it('duyệt: chốt trước khi gọi n8n, ghi APPROVED và phản hồi đầu tiên; bấm lần hai bị từ chối rõ ràng', async () => {
      const { lead, viewing } = await booked();
      let statusWhenCalled = '';
      n8n.callWebhook.mockImplementationOnce(async () => { statusWhenCalled = (await leadOf(lead.id)).status; });
      expect(await leads.approve(lead.id, an)).toEqual({ ok: true, mail: 'SENDING' });
      expect(statusWhenCalled).toBe('CONFIRMED');
      expect(n8n.callWebhook).toHaveBeenCalledWith('viewing-admin-action', { event: 'approved', leadId: lead.id, viewingId: viewing.id, by: 'An' });
      expect((await leadOf(lead.id)).firstResponseAt).not.toBeNull();
      expect((await events(lead.id, 'APPROVED'))[0]).toMatchObject({ actorUserId: an.id, note: expect.stringContaining(`viewing=${viewing.id};time=`) });
      expect(await events(lead.id, 'VIEWING_CONFIRMATION_SENT')).toHaveLength(0);
      await expect(leads.approve(lead.id, an)).rejects.toThrow('đã được duyệt');
      expect(n8n.callWebhook).toHaveBeenCalledTimes(1);
    });

    it('hai lượt duyệt cùng lúc (web và link): chỉ một lượt thành công, một lần gọi thư', async () => {
      const { lead, viewing } = await booked();
      const token = await linkFor(viewing.id);
      const results = await Promise.allSettled([leads.approve(lead.id, an), leads.approve(lead.id, manager), viewings.confirmStaffLink(token)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(n8n.callWebhook).toHaveBeenCalledTimes(1);
      expect(await events(lead.id, 'APPROVED')).toHaveLength(1);
    });

    it('không gọi được n8n: vẫn chốt, trả FAILED và ghi sự kiện; hồ sơ khách hiện thư lỗi', async () => {
      const { lead, viewing } = await booked();
      n8n.callWebhook.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      expect(await leads.approve(lead.id, an)).toEqual({ ok: true, mail: 'FAILED' });
      expect((await leadOf(lead.id)).status).toBe('CONFIRMED');
      expect((await events(lead.id, 'VIEWING_CONFIRMATION_FAILED'))[0].note).toContain(`viewing=${viewing.id};`);
      expect(await leads.findDetail(lead.id, an)).toMatchObject({ confirmationMail: 'FAILED', approvalBlocked: false, rescheduleRequest: null });
    });

    it('SMTP lỗi chắc chắn: lịch giữ nguyên, ghi lỗi một lần, trả lời nhắn đúng sale, luồng 2 không đóng khách và vẫn nhắc lịch', async () => {
      const soon = new Date(Date.now() + 5 * HOUR);
      const { lead, viewing } = await booked({}, { viewingTime: soon });
      await leads.approve(lead.id, an);
      const prep = await viewings.l1bPrepare(viewing.id, { event: 'approved', viewingTime: soon.toISOString(), executionId: 'r1' });
      expect(prep.action).toBe('SEND');
      const dto = { event: 'approved' as const, actionId: prep.actionId!, executionId: 'r1', error: 'connect ECONNREFUSED 127.0.0.1:1025' };
      const told = await viewings.l1bFail(viewing.id, dto);
      expect(told).toMatchObject({ assigneeId: an.id, leadId: lead.id, title: expect.stringContaining('hãy gọi khách') });
      expect(JSON.stringify(told.fields)).toContain(lead.phone);
      await viewings.l1bFail(viewing.id, dto); // n8n gọi lại do mất phản hồi
      expect(await events(lead.id, 'VIEWING_CONFIRMATION_FAILED')).toHaveLength(1);
      expect((await db.getRepository(DeliveryAction).findOneByOrFail({ id: prep.actionId! })).status).toBe('FAILED_BEFORE_SEND');
      expect((await leadOf(lead.id)).status).toBe('CONFIRMED');
      expect(await events(lead.id, 'VIEWING_CONFIRMATION_SENT')).toHaveLength(0);

      const due = async () => (await db.query(FOLLOWUP_SELECTOR_SQL)).filter((r: any) => r.lead_id === lead.id).map((r: any) => r.type);
      // Vừa chốt thì thư nhắc hoãn 15 phút để khách không nhận hai thư liền nhau (FOLLOWUP_SELECTOR_SQL)
      expect(await due()).toEqual([]);
      await db.query("UPDATE lead_events SET created_at = created_at - interval '20 minutes' WHERE lead_id = $1 AND type = 'STATUS_CHANGED'", [lead.id]);
      expect(await due()).toEqual(['REMINDER']);
      await db.getRepository(Viewing).update(viewing.id, { viewingTime: new Date(Date.now() - HOUR) });
      expect(await due()).not.toContain('EXPIRE_LEAD');
    });

    it('SMTP đứt giữa chừng: chờ đối soát, không gửi lại; quản lý xác nhận đã gửi thì ghi VIEWING_CONFIRMATION_SENT theo lúc gửi', async () => {
      const { lead, viewing } = await booked();
      await leads.approve(lead.id, an);
      const prep = await viewings.l1bPrepare(viewing.id, { event: 'approved' });
      const told = await viewings.l1bFail(viewing.id, { event: 'approved', actionId: prep.actionId!, error: 'read ECONNRESET' });
      expect(told.title).toContain('Chưa chắc thư đã tới');
      expect((await viewings.l1bPrepare(viewing.id, { event: 'approved' })).action).toBe('REVIEW');
      const [row] = await delivery.listReview();
      expect(row).toMatchObject({ id: prep.actionId, leadName: lead.name, reason: 'read ECONNRESET' });
      await delivery.resolve(row.id, { resolution: 'delivered', note: 'Thấy trong hộp thư đã gửi' }, manager);
      const [sent] = await events(lead.id, 'VIEWING_CONFIRMATION_SENT');
      expect(sent.note).toBe(`viewing=${viewing.id};time=${viewing.viewingTime.toISOString()}`);
      expect(sent.createdAt.getTime()).toBe(row.attemptedAt.getTime());
      expect(await delivery.listReview()).toHaveLength(0);
      expect((await viewings.l1bPrepare(viewing.id, { event: 'approved' })).action).toBe('SKIP');
      expect((await leads.findDetail(lead.id, an)).confirmationMail).toBe('SENT');
    });

    it('khách không có email: vẫn chốt, không mở lượt gửi thư, sale được báo gọi khách', async () => {
      const { lead, viewing } = await booked({ email: null });
      expect(await leads.approve(lead.id, an)).toEqual({ ok: true, mail: 'NO_EMAIL' });
      const prep = await viewings.l1bPrepare(viewing.id, { event: 'approved' });
      expect(prep).toMatchObject({ action: 'TELL_STAFF', actionId: null, reason: 'Khách không có địa chỉ email' });
      expect(await viewings.l1bFail(viewing.id, { event: 'approved', error: 'Khách không có địa chỉ email' })).toMatchObject({ assigneeId: an.id });
      expect(await db.getRepository(DeliveryAction).count()).toBe(0);
      expect(await events(lead.id, 'VIEWING_CONFIRMATION_FAILED')).toHaveLength(1);
    });
  });

  describe('điều kiện duyệt', () => {
    const refused = async (lead: Lead, message: RegExp) => {
      await expect(leads.approve(lead.id, an)).rejects.toThrow(message);
      expect((await leadOf(lead.id)).status).toBe('NEW');
      expect(n8n.callWebhook).not.toHaveBeenCalled();
    };
    it('từ chối khi đã qua giờ hẹn', async () => refused((await booked({}, { viewingTime: new Date(Date.now() - MIN) })).lead, /tới giờ hẹn/));
    it('từ chối khi khách chưa có buổi xem đang mở', async () => {
      await refused(await customer({ status: 'NEW' }), /chưa có lịch xem/);
      await refused((await booked({}, { status: 'CANCELLED' })).lead, /chưa có lịch xem/);
    });
    it.each([['SOLD', /đã bán/], ['HIDDEN', /ngừng bán/]])('căn %s: từ chối ở web, link và l1b-prepare', async (status, message) => {
      const { lead, viewing } = await booked();
      await db.getRepository(Property).update(house.id, { status });
      await refused(lead, message);
      await expect(viewings.confirmStaffLink(await linkFor(viewing.id))).rejects.toThrow(message);
      // Đã chốt rồi căn mới bán: không gửi thư khẳng định lịch, báo sale gọi khách
      await db.getRepository(Lead).update(lead.id, { status: 'CONFIRMED' });
      expect(await viewings.l1bPrepare(viewing.id, { event: 'approved' })).toMatchObject({ action: 'TELL_STAFF', reason: expect.stringMatching(message) });
    });
    it('căn đang giữ cọc cho khách khác: khách dự phòng vẫn được chốt lịch', async () => {
      const { lead } = await booked();
      await db.getRepository(Property).update(house.id, { status: 'RESERVED' });
      await leads.approve(lead.id, an);
      expect((await leadOf(lead.id)).status).toBe('CONFIRMED');
    });
    it('AI đang chấm: chặn trong 10 phút đầu của yêu cầu này, sau đó duyệt được', async () => {
      const { lead, viewing } = await booked({ automationStatus: 'PENDING', createdAt: new Date(Date.now() - 30 * 24 * HOUR) });
      expect((await viewingOf(viewing.id)).createdAt).toBeInstanceOf(Date);
      expect((await leads.findDetail(lead.id, an)).approvalBlocked).toBe(true);
      await refused(lead, /AI chưa chấm/);
      await db.getRepository(Viewing).update(viewing.id, { createdAt: new Date(Date.now() - 11 * MIN) });
      expect((await leads.findDetail(lead.id, an)).approvalBlocked).toBe(false);
      await leads.approve(lead.id, an);
    });
    it('callback n8n không chuyển sang CONFIRMED được khi không có buổi xem mở', async () => {
      const lead = await customer({ status: 'NEW' });
      await expect(leads.updateStatus(lead.id, { status: 'CONFIRMED' })).rejects.toThrow(BadRequestException);
    });
  });

  describe('link duyệt gắn với người phụ trách', () => {
    it('chuyển sale: link cũ bị từ chối, link mới cấp dùng được; ai cũng không đổi được bằng link cũ', async () => {
      const { lead, viewing } = await booked();
      const old = await linkFor(viewing.id);
      await db.getRepository(Lead).update(lead.id, { assignedUserId: binh.id });
      expect(await viewings.previewStaffLink(old)).toMatchObject({ canAct: false, refusal: expect.stringContaining('chuyển cho người khác') });
      await expect(viewings.confirmStaffLink(old)).rejects.toThrow('chuyển cho người khác');
      expect((await leadOf(lead.id)).status).toBe('NEW');
      expect(await viewings.confirmStaffLink(await linkFor(viewing.id))).toMatchObject({ ok: true, mail: 'SENDING' });
    });
    it('khoá tài khoản người phụ trách thì link trong email cũ hết dùng được', async () => {
      const { lead, viewing } = await booked();
      const token = await linkFor(viewing.id);
      const owner = (await leadOf(lead.id)).assignedUserId!;
      await db.getRepository(User).update(owner, { active: false });
      try {
        await expect(viewings.confirmStaffLink(token)).rejects.toThrow('đã bị khoá');
        expect((await leadOf(lead.id)).status).toBe('NEW');
      } finally {
        await db.getRepository(User).update(owner, { active: true });
      }
    });
    it('link gửi trước bản này (không có người phụ trách) dùng được tới giờ hẹn', async () => {
      const { lead, viewing } = await booked();
      const legacy = signStaffLink({ viewingId: viewing.id, action: 'approve' });
      await db.getRepository(Lead).update(lead.id, { assignedUserId: binh.id });
      await viewings.confirmStaffLink(legacy);
      expect((await leadOf(lead.id)).status).toBe('CONFIRMED');
    });
  });

  describe('nhân viên đặt lịch hộ', () => {
    it('chốt ngay, không cần tròn giờ, tính là phản hồi đầu tiên, nhờ 1b gửi thư', async () => {
      const lead = await customer({ interestedPropertyIds: [villa.id] });
      const time = slot(20, 10, 30); // xa hơn 14 ngày, không tròn giờ
      const { viewing, mail } = await viewings.bookForLead(lead.id, { propertyId: house.id, viewingTime: time.toISOString() }, an);
      expect(mail).toBe('SENDING');
      expect(await leadOf(lead.id)).toMatchObject({ status: 'CONFIRMED', interestedPropertyIds: [villa.id, house.id] });
      expect((await leadOf(lead.id)).firstResponseAt).not.toBeNull();
      expect(viewing).toMatchObject({ leadId: lead.id, propertyId: house.id, status: 'NEW' });
      expect(viewing.manageToken).toMatch(/^[0-9a-f]{32}$/);
      expect((await events(lead.id, 'APPROVED'))[0].actorUserId).toBe(an.id);
      expect(n8n.callWebhook).toHaveBeenCalledWith('viewing-admin-action', { event: 'approved', leadId: lead.id, viewingId: viewing.id, by: 'An' });
      expect((await viewings.l1bPrepare(viewing.id, { event: 'approved' })).action).toBe('SEND');
    });
    it('khách không có email và khách đã xem nhà đều đặt được', async () => {
      const lead = await customer({ status: 'VIEWED', email: null });
      expect((await viewings.bookForLead(lead.id, { propertyId: house.id, viewingTime: slot(2).toISOString() }, manager)).mail).toBe('NO_EMAIL');
    });
    it('từ chối: khách người khác, đã đóng, đang cọc, đã ký, đang có lịch', async () => {
      const book = (lead: Lead, user = an) => viewings.bookForLead(lead.id, { propertyId: villa.id, viewingTime: slot(5).toISOString() }, user);
      await expect(book(await customer({ assignedUserId: binh.id }))).rejects.toThrow(ForbiddenException);
      await expect(book(await customer({ status: 'LOST' }))).rejects.toThrow(/mở lại khách/);
      await expect(book(await customer({ status: 'DEPOSIT' }))).rejects.toThrow(/hợp đồng/);
      await expect(book(await customer({ status: 'SIGNED' }))).rejects.toThrow(/hợp đồng/);
      await expect(book((await booked()).lead)).rejects.toThrow(/đang có lịch xem/);
      await expect(book((await booked({ status: 'CONFIRMED' })).lead)).rejects.toThrow(/đang có lịch xem/);
      expect(await db.getRepository(Viewing).countBy({ propertyId: villa.id })).toBe(0);
      expect(n8n.callWebhook).not.toHaveBeenCalled();
    });
    it('từ chối: căn không mở bán, quá khứ, ngoài giờ, trùng căn 60 phút, sale bận 90 phút', async () => {
      const lead = await customer();
      const book = (propertyId: number, time: Date) => viewings.bookForLead(lead.id, { propertyId, viewingTime: time.toISOString() }, an);
      await booked({ assignedUserId: binh.id }, { viewingTime: slot(5, 10) });
      await expect(book(house.id, slot(5, 10, 30))).rejects.toThrow(/đã có khách hẹn/);
      await booked({ assignedUserId: an.id }, { viewingTime: slot(6, 10) });
      await expect(book(villa.id, slot(6, 11))).rejects.toThrow(/Sale An/);
      await expect(book(villa.id, slot(5, 21))).rejects.toThrow(/08:00–19:00/);
      await expect(book(villa.id, new Date(Date.now() - HOUR))).rejects.toThrow(/tương lai/);
      await expect(book(999, slot(5))).rejects.toThrow(ConflictException);
      for (const status of ['RESERVED', 'SOLD', 'HIDDEN']) {
        await db.getRepository(Property).update(villa.id, { status });
        await expect(book(villa.id, slot(5))).rejects.toThrow(/không nhận lịch xem/);
      }
      expect((await leadOf(lead.id)).status).toBe('CONSULTING');
    });
    it('hai người đặt cùng lúc cho một khách: chỉ một buổi xem', async () => {
      const lead = await customer();
      const results = await Promise.allSettled([
        viewings.bookForLead(lead.id, { propertyId: house.id, viewingTime: slot(4).toISOString() }, an),
        viewings.bookForLead(lead.id, { propertyId: villa.id, viewingTime: slot(5).toISOString() }, manager),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await db.getRepository(Viewing).countBy({ leadId: lead.id })).toBe(1);
    });
  });

  describe('khách tự huỷ hoặc xin đổi giờ', () => {
    it('huỷ: báo sale phụ trách sau khi đã lưu; n8n treo không làm khách phải chờ', async () => {
      const { lead, viewing } = await booked({ status: 'CONFIRMED', approvalUrl: 'http://n8n/old' });
      n8n.notifyStaff.mockReturnValue(new Promise(() => undefined));
      expect(await viewings.customerCancel(viewing.manageToken!)).toEqual({ ok: true });
      expect((await leadOf(lead.id)).status).toBe('CONSULTING');
      expect((await viewingOf(viewing.id)).status).toBe('CANCELLED');
      expect((await db.query('SELECT approval_url FROM leads WHERE id = $1', [lead.id]))[0].approval_url).toBeNull();
      expect(n8n.notifyStaff).toHaveBeenCalledTimes(1);
      const told = n8n.notifyStaff.mock.calls[0][0];
      expect(told).toMatchObject({ assigneeId: an.id, leadId: lead.id, title: `Khách huỷ lịch xem: ${lead.name}` });
      expect(told.fields.map((f: any) => f.value)).toEqual([lead.name, lead.phone, 'Sơn Trà', expect.any(String)]);
      expect(told.actions[0].url).toContain(`/admin/leads/${lead.id}`);
      await expect(viewings.customerCancel(viewing.manageToken!)).rejects.toThrow(BadRequestException);
      expect(n8n.notifyStaff).toHaveBeenCalledTimes(1);
    });

    it('huỷ và điểm danh "đã đến" cùng lúc: đúng một việc thắng, ATTENDED không bao giờ thành CANCELLED', async () => {
      for (let round = 0; round < 15; round++) {
        const { lead, viewing } = await booked({ status: 'CONFIRMED' }, { viewingTime: new Date(Date.now() + 10 * MIN), propertyId: house.id });
        const [cancel, attend] = await Promise.allSettled([
          viewings.customerCancel(viewing.manageToken!),
          viewings.recordAttendance(viewing.id, { outcome: 'ATTENDED' }, an),
        ]);
        expect([cancel.status, attend.status].sort()).toEqual(['fulfilled', 'rejected']);
        const state = [(await viewingOf(viewing.id)).status, (await leadOf(lead.id)).status];
        expect(state).toEqual(attend.status === 'fulfilled' ? ['ATTENDED', 'VIEWED'] : ['CANCELLED', 'CONSULTING']);
      }
    }, 60000);

    it('huỷ, duyệt, hoàn tất thư và xin đổi giờ cùng lúc: không deadlock, trạng thái khớp nhau', async () => {
      for (let round = 0; round < 15; round++) {
        const { lead, viewing } = await booked({ status: 'CONFIRMED' });
        const prep = await viewings.l1bPrepare(viewing.id, { event: 'approved' });
        await viewings.customerRescheduleRequest(viewing.manageToken!, 'Chiều');
        const results = await Promise.allSettled([
          viewings.l1bFinalize(viewing.id, { event: 'approved', actionId: prep.actionId!, viewingTime: viewing.viewingTime.toISOString(), receipt: '<x>' }),
          viewings.customerCancel(viewing.manageToken!),
          viewings.resolveRescheduleTask(viewing.id, {}, an),
          viewings.customerRescheduleRequest(viewing.manageToken!, 'Tối'),
          viewings.update(viewing.id, { viewingTime: slot(4 + round, 15).toISOString() }, an),
        ]);
        for (const r of results) if (r.status === 'rejected') expect(String(r.reason.message)).not.toMatch(/deadlock/i);
        const now = await viewingOf(viewing.id);
        expect((await leadOf(lead.id)).status).toBe(now.status === 'CANCELLED' ? 'CONSULTING' : 'CONFIRMED');
        if (now.status === 'CANCELLED') expect(await db.getRepository(ViewingRescheduleTask).countBy({ viewingId: viewing.id, status: 'OPEN' })).toBe(0);
        await db.getRepository(Viewing).update(viewing.id, { status: 'CANCELLED' });
      }
    }, 60000);

    it('xin đổi giờ: báo sale một lần trong 10 phút, kèm lời khách; khách chưa có người phụ trách thì báo quản lý', async () => {
      const { lead, viewing } = await booked();
      await viewings.customerRescheduleRequest(viewing.manageToken!, 'Chiều thứ 7');
      await viewings.customerRescheduleRequest(viewing.manageToken!, 'Chiều thứ 7');
      expect(n8n.notifyStaff).toHaveBeenCalledTimes(1);
      expect(n8n.notifyStaff.mock.calls[0][0]).toMatchObject({ assigneeId: an.id, note: 'Chiều thứ 7', title: `Khách xin đổi giờ xem: ${lead.name}` });
      expect((await leads.findDetail(lead.id, an)).rescheduleRequest).toMatchObject({ note: 'Chiều thứ 7' });
      const other = await booked({ assignedUserId: null });
      await viewings.customerRescheduleRequest(other.viewing.manageToken!);
      expect(n8n.notifyStaff.mock.calls[1][0].assigneeId).toBeNull();
    });

    it('khách chưa có người phụ trách: việc đổi giờ giao cho quản lý còn hoạt động, bỏ qua tài khoản đã khoá', async () => {
      const assignee = async () => {
        const { viewing } = await booked({ assignedUserId: null }, { propertyId: villa.id });
        await viewings.customerRescheduleRequest(viewing.manageToken!);
        return (await db.getRepository(ViewingRescheduleTask).findOneByOrFail({ viewingId: viewing.id })).assignedUserId;
      };
      const second = await db.getRepository(User).save({ name: 'Quản lý 2', email: 'ql2@example.test', role: 'MANAGER', passwordHash: 'x' });
      expect(await assignee()).toBe(manager.id);
      await db.getRepository(User).update(manager.id, { active: false });
      expect(await assignee()).toBe(second.id);
      await db.getRepository(User).update(second.id, { active: false });
      expect(await assignee()).toBeNull();
    });

    it('giữ giờ cũ: đóng yêu cầu, báo khách lịch không đổi; không có email hoặc n8n lỗi thì trả về để sale gọi', async () => {
      const { lead, viewing } = await booked({ status: 'CONFIRMED' });
      await viewings.customerRescheduleRequest(viewing.manageToken!);
      expect(await viewings.resolveRescheduleTask(viewing.id, {}, an)).toMatchObject({ status: 'RESOLVED', mail: 'SENDING' });
      expect(n8n.notifyCustomer).toHaveBeenCalledWith(expect.objectContaining({ to: lead.email, subject: expect.stringContaining('giữ nguyên giờ cũ') }));
      expect((await viewingOf(viewing.id)).viewingTime.getTime()).toBe(viewing.viewingTime.getTime());

      const silent = await booked({ email: null });
      await viewings.customerRescheduleRequest(silent.viewing.manageToken!);
      expect((await viewings.resolveRescheduleTask(silent.viewing.id, {}, an)).mail).toBe('NO_EMAIL');
      const down = await booked();
      await viewings.customerRescheduleRequest(down.viewing.manageToken!);
      n8n.notifyCustomer.mockResolvedValueOnce(false);
      expect((await viewings.resolveRescheduleTask(down.viewing.id, {}, an)).mail).toBe('FAILED');
    });
  });

  describe('đổi giờ', () => {
    const letter = async (viewingId: number, executionId: string) => {
      const prep = await viewings.l1bPrepare(viewingId, { event: 'rescheduled', executionId, viewingTime: (await viewingOf(viewingId)).viewingTime.toISOString() });
      if (prep.action === 'SEND')
        await viewings.l1bFinalize(viewingId, { event: 'rescheduled', actionId: prep.actionId!, viewingTime: (await viewingOf(viewingId)).viewingTime.toISOString(), receipt: `<${executionId}>` });
      return prep.action;
    };
    it('10:00 -> 14:00 -> 10:00 -> 14:00: mỗi lần đổi khách nhận đúng một thư, chạy lại không gửi thêm', async () => {
      const { lead, viewing } = await booked({ status: 'CONFIRMED' }, { viewingTime: slot(3, 10) });
      for (const [i, hour] of [14, 10, 14].entries()) {
        const moved = await viewings.update(viewing.id, { viewingTime: slot(3, hour).toISOString() }, an);
        expect(moved.mail).toBe('SENDING');
        expect(await letter(viewing.id, `run-${i}`)).toBe('SEND');
        expect(await letter(viewing.id, `retry-${i}`)).toBe('SKIP');
      }
      expect(await db.getRepository(DeliveryAction).countBy({ status: 'COMPLETED' })).toBe(3);
      expect(await events(lead.id, 'VIEWING_CONFIRMATION_SENT')).toHaveLength(3);
    });
    it('hai lần đổi liên tiếp trước khi n8n chạy: lần chạy cũ bỏ thư soạn theo giờ cũ', async () => {
      const { viewing } = await booked({ status: 'CONFIRMED' });
      await viewings.update(viewing.id, { viewingTime: slot(3, 14).toISOString() }, an);
      await viewings.update(viewing.id, { viewingTime: slot(3, 16).toISOString() }, an);
      expect((await viewings.l1bPrepare(viewing.id, { event: 'rescheduled', viewingTime: slot(3, 14).toISOString() })).action).toBe('SKIP');
      expect((await viewings.l1bPrepare(viewing.id, { event: 'rescheduled', viewingTime: slot(3, 16).toISOString() })).action).toBe('SEND');
    });
    it('n8n lỗi: giờ mới vẫn giữ, trả FAILED và ghi sự kiện; lịch chưa duyệt thì không gửi thư', async () => {
      const { lead, viewing } = await booked({ status: 'CONFIRMED' });
      n8n.callWebhook.mockRejectedValueOnce(new Error('down'));
      const moved = await viewings.update(viewing.id, { viewingTime: slot(3, 14).toISOString() }, an);
      expect(moved.mail).toBe('FAILED');
      expect((await viewingOf(viewing.id)).viewingTime.getTime()).toBe(slot(3, 14).getTime());
      expect((await events(lead.id, 'VIEWING_CONFIRMATION_FAILED'))[0].note).toContain(slot(3, 14).toISOString());
      const pending = await booked({ assignedUserId: binh.id }, { propertyId: villa.id });
      expect((await viewings.update(pending.viewing.id, { viewingTime: slot(4, 14).toISOString() }, binh)).mail).toBeNull();
    });
  });

  it('điểm danh: "đã đến" từ 30 phút trước, "không đến" chỉ từ giờ hẹn', async () => {
    const soon = await booked({ status: 'CONFIRMED' }, { viewingTime: new Date(Date.now() + 20 * MIN) });
    for (const dto of [{ outcome: 'NO_SHOW', next: 'CLOSE' }, { outcome: 'NO_SHOW', next: 'RESCHEDULE', viewingTime: slot(3).toISOString() }])
      await expect(viewings.recordAttendance(soon.viewing.id, dto, an)).rejects.toThrow('Chưa tới giờ hẹn');
    await viewings.recordAttendance(soon.viewing.id, { outcome: 'ATTENDED' }, an);
    const past = await booked({ status: 'CONFIRMED' }, { viewingTime: new Date(Date.now() - MIN) });
    expect(await viewings.recordAttendance(past.viewing.id, { outcome: 'NO_SHOW', next: 'RESCHEDULE', viewingTime: slot(3).toISOString() }, an)).toMatchObject({ status: 'CONFIRMED', mail: 'SENDING' });
    expect(await events(past.lead.id, 'VIEWING_NO_SHOW')).toHaveLength(1);
  });
});
