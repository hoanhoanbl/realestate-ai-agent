import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { of } from 'rxjs';
import type { AuthUser } from '../auth/auth.types';
import { ChatLog } from '../chat-logs/chat-log.entity';
import { ContractsService } from '../contracts/contracts.service';
import { Contract } from '../contracts/entities/contract.entity';
import { Feedback } from '../feedback/entities/feedback.entity';
import { FeedbackService } from '../feedback/feedback.service';
import { FeedbackWork, FeedbackWorkAlert, FeedbackWorkHistory } from '../feedback/feedback-work.entity';
import { Property } from '../properties/entities/property.entity';
import { StatsService } from '../stats/stats.service';
import { User } from '../users/entities/user.entity';
import { ViewingRescheduleTask } from '../viewings/entities/viewing-reschedule-task.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { ViewingsService } from '../viewings/viewings.service';
import { LeadEvent } from './entities/lead-event.entity';
import { Lead } from './entities/lead.entity';
import { LeadIntakeService } from './lead-intake.service';
import { LeadsService } from './leads.service';

// Quyền theo người phụ trách: sale chỉ xem và xử lý khách của mình. Chỉ chạy trên PostgreSQL tạm, giống FE-33.
const url = process.env.FE33_TEST_DATABASE_URL;
const HOUR = 3600000;

(url ? describe : describe.skip)('Quyền theo người phụ trách (PostgreSQL thật)', () => {
  let db: DataSource;
  let intake: LeadIntakeService;
  let leads: LeadsService;
  let viewings: ViewingsService;
  let contracts: ContractsService;
  let feedback: FeedbackService;
  let stats: StatsService;
  let webhook: jest.Mock;
  let manager: AuthUser;
  let an: AuthUser;
  let binh: AuthUser;
  let house: Property;
  let seq = 0;

  beforeAll(async () => {
    const target = new URL(url!);
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '55433' || target.pathname !== '/fe33_test')
      throw new Error('Chỉ dùng DB tạm localhost:55433/fe33_test');
    db = new DataSource({
      type: 'postgres', url, synchronize: true,
      entities: [Lead, LeadEvent, User, Property, Viewing, ViewingRescheduleTask, ChatLog, Contract, Feedback, FeedbackWork, FeedbackWorkHistory, FeedbackWorkAlert],
    });
    await db.initialize();
    webhook = jest.fn().mockResolvedValue(undefined);
    const n8n = { callWebhook: webhook, notifyStaff: jest.fn().mockResolvedValue(true), notifyCustomer: jest.fn().mockResolvedValue(true) } as any;
    const repo = <T extends object>(e: new () => T) => db.getRepository(e);
    leads = new LeadsService(repo(Lead), repo(LeadEvent), repo(Viewing), repo(Property), n8n);
    intake = new LeadIntakeService(repo(Lead));
    viewings = new ViewingsService(repo(Viewing), repo(Lead), repo(Property), { post: () => of({}) } as any, leads, n8n, intake);
    contracts = new ContractsService(repo(Contract), repo(Lead), repo(Viewing), repo(Property), leads, n8n, { summary: async () => null } as any);
    feedback = new FeedbackService(repo(Feedback), repo(Viewing), repo(Property), leads, n8n, {} as any);
    stats = new StatsService(repo(Lead));
  });
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
  });
  beforeEach(async () => {
    webhook.mockClear();
    await db.query('TRUNCATE feedback_work_alerts, feedback_work_history, feedback_work, feedbacks, contracts, leads, lead_events, users, properties, viewings, viewing_reschedule_tasks, chat_logs RESTART IDENTITY');
    const user = async (name: string, role: 'SALE' | 'MANAGER'): Promise<AuthUser> => {
      const u = await db.getRepository(User).save({ name, email: `${role}-${name}@example.test`, role, passwordHash: 'x' });
      return { id: u.id, name: u.name, email: u.email, role };
    };
    manager = await user('Quản lý', 'MANAGER');
    an = await user('An', 'SALE');
    binh = await user('Bình', 'SALE');
    house = await db.getRepository(Property).save({ name: 'Sơn Trà', address: 'Đà Nẵng', price: 3000000000, area: 50, type: 'HOUSE', status: 'AVAILABLE' });
  });

  async function booked(owner: AuthUser | null, status = 'NEW', viewingStatus = 'NEW', hours = 72) {
    seq++;
    const lead = await db.getRepository(Lead).save({
      name: `Khách ${seq}`, phone: `091${String(seq).padStart(7, '0')}`, email: `k${seq}@example.test`, source: 'direct',
      status, level: 'HOT', automationStatus: 'COMPLETED', assignedUserId: owner?.id ?? null,
    });
    const viewing = await db.getRepository(Viewing).save({
      leadId: lead.id, propertyId: house.id, viewingTime: new Date(Date.now() + hours * HOUR), status: viewingStatus, manageToken: `t${seq}`,
    });
    return { lead, viewing };
  }
  const contractFor = (leadId: number, status = 'SENT') =>
    db.getRepository(Contract).save({ leadId, propertyId: house.id, depositAmount: 1e8, propertyPrice: 3e9, status, signToken: `sign-${leadId}`, createdBy: 'x' } as any) as unknown as Promise<Contract>;

  it('danh sách khách: sale chỉ thấy khách của mình, khách chưa phân công chỉ quản lý thấy', async () => {
    const mine = await booked(an);
    const other = await booked(binh);
    const none = await booked(null);
    expect((await leads.findAll(an)).map((l) => l.id)).toEqual([mine.lead.id]);
    expect((await leads.findAll(an, 'COLD'))).toEqual([]);
    expect((await leads.findAll(manager)).map((l) => l.id).sort()).toEqual([mine.lead.id, other.lead.id, none.lead.id].sort());
    await expect(leads.findDetail(none.lead.id, an)).rejects.toThrow(ForbiddenException);
  });

  it('hồ sơ, lịch sử, cảm nhận và mã quản lý lịch của khách người khác đều bị chặn', async () => {
    const mine = await booked(an);
    const other = await booked(binh);
    for (const read of [leads.findDetail, leads.findEvents, leads.findOneFor]) {
      await expect(read.call(leads, other.lead.id, an)).rejects.toThrow(ForbiddenException);
      await expect(read.call(leads, mine.lead.id, an)).resolves.toBeDefined();
      await expect(read.call(leads, other.lead.id, manager)).resolves.toBeDefined();
    }
    await expect(feedback.findByLead(other.lead.id, an)).rejects.toThrow(ForbiddenException);
    await expect(feedback.findByLead(mine.lead.id, an)).resolves.toBeNull();
    expect((await viewings.findAll(an)).map((v) => v.manageToken)).toEqual([mine.viewing.manageToken]);
    expect(await viewings.findAll(manager)).toHaveLength(2);
  });

  it('lịch chung: buổi của sale khác chỉ còn giờ, căn và tên sale; không lộ dữ liệu khách', async () => {
    const mine = await booked(an);
    const other = await booked(binh, 'CONFIRMED');
    const done = await booked(binh, 'SIGNED', 'ATTENDED', -48);
    await booked(binh, 'CONSULTING', 'CANCELLED');
    await booked(binh, 'LOST', 'NEW');
    const rows = await viewings.findSchedule(an);
    expect(rows.map((r) => r.id).sort()).toEqual([mine.viewing.id, other.viewing.id, done.viewing.id].sort());

    expect(rows.find((r) => r.id === mine.viewing.id)).toMatchObject({ canOpen: true, leadId: mine.lead.id, leadName: mine.lead.name, assignedUserName: 'An' });
    const masked = rows.find((r) => r.id === other.viewing.id)!;
    expect(masked).toMatchObject({
      canOpen: false, leadId: null, leadName: null, leadPhone: null, leadLevel: null, leadStatus: 'CONFIRMED',
      assignedUserId: binh.id, assignedUserName: 'Bình', propertyName: 'Sơn Trà',
    });
    expect(rows.find((r) => r.id === done.viewing.id)!.leadStatus).toBeNull();
    const text = JSON.stringify(rows.filter((r) => !r.canOpen));
    for (const { lead } of [other, done]) {
      expect(text).not.toContain(lead.name);
      expect(text).not.toContain(lead.phone);
    }
    const all = await viewings.findSchedule(manager);
    expect(all).toHaveLength(5);
    expect(all.every((r) => r.canOpen && r.leadName !== null)).toBe(true);
  });

  it('sale không duyệt, đổi giờ, điểm danh hay đóng được khách của người khác', async () => {
    const other = await booked(binh);
    const visited = await booked(binh, 'CONFIRMED', 'NEW', -1);
    const time = new Date(Date.now() + 96 * HOUR);
    time.setUTCHours(3, 0, 0, 0);
    await expect(leads.approve(other.lead.id, an)).rejects.toThrow(ForbiddenException);
    await expect(leads.adminSetStatus(other.lead.id, { status: 'LOST', reason: 'OTHER' }, an)).rejects.toThrow(ForbiddenException);
    await expect(leads.adminSetStatus(visited.lead.id, { status: 'VIEWED' }, an)).rejects.toThrow(ForbiddenException);
    await expect(viewings.update(other.viewing.id, { viewingTime: time.toISOString() }, an)).rejects.toThrow(ForbiddenException);
    await expect(viewings.recordAttendance(visited.viewing.id, { outcome: 'ATTENDED' }, an)).rejects.toThrow(ForbiddenException);
    await expect(viewings.recordAttendance(visited.viewing.id, { outcome: 'NO_SHOW', next: 'CLOSE' }, an)).rejects.toThrow(ForbiddenException);

    expect(webhook).not.toHaveBeenCalled();
    expect((await db.getRepository(Lead).findOneByOrFail({ id: other.lead.id })).status).toBe('NEW');
    const after = await db.getRepository(Viewing).findOneByOrFail({ id: other.viewing.id });
    expect([after.status, after.viewingTime.getTime()]).toEqual(['NEW', other.viewing.viewingTime.getTime()]);

    // Người phụ trách và quản lý vẫn làm được
    await viewings.update(other.viewing.id, { viewingTime: time.toISOString() }, binh);
    await leads.approve(other.lead.id, binh);
    await viewings.recordAttendance(visited.viewing.id, { outcome: 'ATTENDED' }, manager);
  });

  it('yêu cầu đổi giờ đi theo người đang phụ trách khách, kể cả khi khách vừa được chuyển', async () => {
    const { lead, viewing } = await booked(an);
    await viewings.customerRescheduleRequest(viewing.manageToken!, 'Bận sáng');
    expect(await viewings.listRescheduleTasks(an)).toHaveLength(1);
    await db.getRepository(Lead).update(lead.id, { assignedUserId: binh.id });
    expect(await viewings.listRescheduleTasks(an)).toHaveLength(0);
    expect(await viewings.listRescheduleTasks(binh)).toHaveLength(1);
    await expect(viewings.resolveRescheduleTask(viewing.id, {}, an)).rejects.toThrow(ForbiddenException);
    await viewings.resolveRescheduleTask(viewing.id, {}, binh);
  });

  it('hợp đồng: sale chỉ thấy và xử lý hợp đồng của khách mình, không lấy được link ký của khách khác', async () => {
    const mine = await booked(an, 'DEPOSIT', 'ATTENDED', -48);
    const own = await contractFor(mine.lead.id, 'SIGNED');
    const other = await booked(binh, 'DEPOSIT', 'ATTENDED', -48);
    // Hai hợp đồng còn hiệu lực không cùng một căn được nên hợp đồng thứ hai ở căn khác
    house = await db.getRepository(Property).save({ name: 'Hải Châu', address: 'Đà Nẵng', price: 3000000000, area: 50, type: 'HOUSE', status: 'RESERVED' });
    const theirs = await contractFor(other.lead.id);

    expect((await contracts.findAll(an)).map((c) => c.id)).toEqual([own.id]);
    expect(await contracts.findAll(manager)).toHaveLength(2);
    for (const call of [contracts.findDetail, contracts.assertAccess, contracts.retryDraft, contracts.cancelDraft])
      await expect(call.call(contracts, theirs.id, an)).rejects.toThrow(ForbiddenException);
    expect((await contracts.findDetail(theirs.id, binh)).signUrl).toContain('sign-');
    await expect(contracts.assertAccess(theirs.id, manager)).resolves.toBeUndefined();
  });

  it('lập hợp đồng: chặn khách người khác; căn đã có hợp đồng thì không nêu tên khách của sale khác', async () => {
    const other = await booked(binh, 'VIEWED', 'ATTENDED', -48);
    await expect(contracts.create({ leadId: other.lead.id, depositAmount: 1e8 }, an)).rejects.toThrow(ForbiddenException);

    await contractFor(other.lead.id);
    const mine = await booked(an, 'VIEWED', 'ATTENDED', -48);
    const refused = (user: AuthUser) => contracts.create({ leadId: mine.lead.id, depositAmount: 1e8 }, user).catch((e) => e);
    const forSale = await refused(an);
    expect(forSale).toBeInstanceOf(ConflictException);
    expect(forSale.message).not.toContain(other.lead.name);
    expect((await refused(manager)).message).toContain(other.lead.name);
  });

  it('tra số điện thoại: chỉ báo số đã có và ai phụ trách, không nêu tên khách của người khác', async () => {
    const { lead } = await booked(binh);
    expect(await intake.lookup(lead.phone, an)).toEqual({
      id: lead.id, canOpen: false, name: null, status: null, assignedUserId: binh.id, assignedUserName: 'Bình',
    });
    expect(await intake.lookup(lead.phone, binh)).toMatchObject({ canOpen: true, name: lead.name, status: 'NEW' });
    const dto = { name: 'Trùng', phone: lead.phone, source: 'hotline' };
    const clash = await intake.create(dto, an).catch((e) => e);
    expect(clash).toBeInstanceOf(ConflictException);
    expect(clash.message).toContain('Bình');
    expect(clash.message).not.toContain(lead.name);
  });

  it('số liệu Tổng quan và việc cần làm của sale chỉ tính trên khách của mình', async () => {
    const mine = await booked(an, 'CONFIRMED', 'NEW', -2);
    await booked(binh, 'CONFIRMED', 'NEW', -2);
    await booked(binh, 'SIGNED', 'ATTENDED', -48);
    expect(await stats.getStats(an)).toMatchObject({ total: 1, hot: 1, byAssignee: [{ assignedUserId: an.id, count: 1 }] });
    expect(await stats.getStats(manager)).toMatchObject({ total: 3, hot: 3 });
    expect(await stats.getFunnel(an)).toMatchObject({ total: 1, conversionRate: 0 });
    expect(await stats.getFunnel(manager)).toMatchObject({ total: 3 });
    expect((await stats.getTasks(an)).pendingAttendance.map((r: { leadId: number }) => r.leadId)).toEqual([mine.lead.id]);
    expect((await stats.getTasks(manager)).pendingAttendance).toHaveLength(2);
  });
});
