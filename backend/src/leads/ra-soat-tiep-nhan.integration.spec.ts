import { UsersService } from '../users/users.service';
import { ConflictException, ForbiddenException, Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { of } from 'rxjs';
import request from 'supertest';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { ChatLog } from '../chat-logs/chat-log.entity';
import { ChatLogsController } from '../chat-logs/chat-logs.controller';
import { ChatLogsService } from '../chat-logs/chat-logs.service';
import { Contract } from '../contracts/entities/contract.entity';
import { FOLLOWUP_SELECTOR_SQL } from '../followups/followup-sql';
import { FollowupTask } from '../followups/followup-task.entity';
import { Feedback } from '../feedback/entities/feedback.entity';
import { LADDER_SNAPSHOT_SQL } from '../followups/ladder-sql';
import { FeedbackWork, FeedbackWorkAlert, FeedbackWorkHistory } from '../feedback/feedback-work.entity';
import { Property } from '../properties/entities/property.entity';
import { User } from '../users/entities/user.entity';
import { ViewingRescheduleTask } from '../viewings/entities/viewing-reschedule-task.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { bookableSlots } from '../viewings/viewing-time';
import { ViewingsController } from '../viewings/viewings.controller';
import { ViewingsService } from '../viewings/viewings.service';
import { LeadEvent } from './entities/lead-event.entity';
import { Lead } from './entities/lead.entity';
import { normalizePhone, NORMALIZED_PHONE_SQL, responseDeadline } from './intake-rules';
import { LeadIntakeService, PHONE_BUSY_MESSAGE } from './lead-intake.service';
import { LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';

// Rà soát trước v0.5.0, phần tiếp nhận khách. Chỉ chạy trên PostgreSQL tạm, giống FE-33.
const url = process.env.FE33_TEST_DATABASE_URL;
const slotIso = (n: number) => bookableSlots(new Date())[n].toISOString();

(url ? describe : describe.skip)('Rà soát tiếp nhận khách (PostgreSQL thật)', () => {
  let db: DataSource;
  let intake: LeadIntakeService;
  let viewings: ViewingsService;
  let leads: LeadsService;
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let jwt: JwtService;
  let manager: AuthUser;
  let an: AuthUser;
  let binh: AuthUser;
  let house: Property;
  let house2: Property;
  const notifyStaff = jest.fn().mockResolvedValue(true);
  const webhookPost = jest.fn((..._args: any[]) => of({ data: {} }));
  const SECRET = 'ra-soat-tiep-nhan-test';
  const previousSecret = process.env.WEBHOOK_SECRET;
  const repo = <T extends object>(e: new () => T) => db.getRepository(e);

  // Hồ sơ có đủ thông tin riêng: không chữ nào trong đây được lộ ra đường công khai
  const SECRETS = {
    name: 'Nguyễn Văn Bí Mật', email: 'bimat@example.test', needs: 'Cần bán gấp vì ly hôn', reason: 'Lý do chấm riêng',
    aiReply: 'Thư AI riêng', budget: 7654321000, score: 91, level: 'HOT',
  };
  const secretText = /Bí Mật|bimat|ly hôn|Lý do chấm riêng|Thư AI riêng|7654321000|HOT|91\b/;
  const victim = async (extra: Partial<Lead> = {}) =>
    repo(Lead).save(repo(Lead).create({
      ...SECRETS, phone: '0900000001', phoneNormalized: '0900000001', status: 'CONSULTING', assignedUserId: an.id,
      assignedAt: new Date(Date.now() - 5 * 86400000), responseDueAt: new Date(Date.now() - 4 * 86400000),
      firstResponseAt: new Date(Date.now() - 4 * 86400000), automationStatus: 'COMPLETED', source: 'hotline', ...extra,
    }));
  const booking = (extra: object = {}) => ({
    name: 'Người lạ', email: 'nguoila@example.test', phone: '0900000001', budget: 1000000000,
    propertyId: house.id, viewingTime: slotIso(0), ...extra,
  });
  const events = (leadId: number, type: string) => repo(LeadEvent).findBy({ leadId, type });
  const contract = (leadId: number, status: string) =>
    repo(Contract).save(repo(Contract).create({ leadId, propertyId: house.id, depositAmount: 1, propertyPrice: 10, status }));
  const http = () => request(app.getHttpServer());
  const bearer = async (u: AuthUser) => jwt.signAsync({ sub: u.id, ...u });

  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '55433' || target.pathname !== '/fe33_test') {
      throw new Error('Chỉ được chạy trên localhost:55433/fe33_test');
    }
    db = new DataSource({
      type: 'postgres', url, synchronize: true,
      entities: [Lead, LeadEvent, User, Property, Viewing, ViewingRescheduleTask, ChatLog, Contract, FollowupTask, Feedback,
        FeedbackWork, FeedbackWorkHistory, FeedbackWorkAlert],
    });
    await db.initialize();
    const n8n = { notifyStaff, callWebhook: jest.fn().mockResolvedValue(undefined) } as any;
    intake = new LeadIntakeService(repo(Lead), n8n);
    leads = new LeadsService(repo(Lead), repo(LeadEvent), repo(Viewing), repo(Property), n8n);
    viewings = new ViewingsService(repo(Viewing), repo(Lead), repo(Property), { post: webhookPost } as any, leads, n8n, intake);
    jwt = new JwtService({ secret: 'ra-soat-local-test-only' });
    @Module({
      imports: [ThrottlerModule.forRoot({ throttlers: [{ name: 'booking', ttl: 600000, limit: 1000 }] })],
      controllers: [LeadsController, ViewingsController, ChatLogsController],
      providers: [
        { provide: LeadIntakeService, useValue: intake },
        { provide: LeadsService, useValue: leads },
        { provide: ViewingsService, useValue: viewings },
        { provide: ChatLogsService, useValue: new ChatLogsService(repo(ChatLog)) },
        { provide: JwtService, useValue: jwt },
        { provide: UsersService, useValue: new UsersService(repo(User)) },
        { provide: DataSource, useValue: db },
      ],
    })
    class HttpTestModule {}
    process.env.WEBHOOK_SECRET = SECRET;
    app = await NestFactory.create(HttpTestModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });
  afterAll(async () => {
    if (previousSecret === undefined) delete process.env.WEBHOOK_SECRET;
    else process.env.WEBHOOK_SECRET = previousSecret;
    await app?.close();
    if (db?.isInitialized) await db.destroy();
  });
  beforeEach(async () => {
    notifyStaff.mockClear();
    webhookPost.mockClear();
    await db.query(`TRUNCATE leads, lead_events, users, properties, viewings, viewing_reschedule_tasks, chat_logs, contracts,
      followup_tasks, feedbacks, feedback_work, feedback_work_history, feedback_work_alerts RESTART IDENTITY`);
    const user = async (name: string, email: string, role: 'MANAGER' | 'SALE'): Promise<AuthUser> => {
      const u = await repo(User).save(repo(User).create({ name, email, role, passwordHash: 'x' }));
      return { id: u.id, name, email, role };
    };
    manager = await user('Quản lý', 'm@example.test', 'MANAGER');
    an = await user('An', 'an@example.test', 'SALE');
    binh = await user('Bình', 'binh@example.test', 'SALE');
    const save = (name: string) =>
      repo(Property).save({ name, address: 'HCM', price: 3000000000, area: 50, type: 'HOUSE', status: 'AVAILABLE' });
    house = await save('Nhà A');
    house2 = await save('Nhà B');
  });

  describe('đường công khai không trả thông tin của khách khác', () => {
    it('đặt lịch bằng số của khách cũ: chỉ có mã khách, mã và giờ buổi xem', async () => {
      const lead = await victim();
      const res = await http().post('/api/viewings').send(booking()).expect(201);
      expect(res.body).toEqual({ lead: { id: lead.id }, viewing: { id: expect.any(Number), viewingTime: slotIso(0) } });
      expect(JSON.stringify(res.body)).not.toMatch(secretText);
    });

    it('409 giống hệt nhau dù khách có lịch hay hợp đồng, không nêu giờ, hợp đồng, tên', async () => {
      const lead = await victim({ status: 'NEW' });
      await repo(Viewing).save({ leadId: lead.id, propertyId: house2.id, viewingTime: new Date(slotIso(24)), status: 'NEW' });
      const open = await http().post('/api/viewings').send(booking()).expect(409);
      expect(open.body.message).toBe(PHONE_BUSY_MESSAGE);
      expect(JSON.stringify(open.body)).not.toMatch(secretText);
      expect(open.body.message).not.toMatch(/\d{2}[:/]\d{2}|hợp đồng/i);
      await repo(Viewing).update({ leadId: lead.id }, { status: 'ATTENDED' });
      for (const status of ['DEPOSIT', 'SIGNED']) {
        await repo(Lead).update(lead.id, { status });
        const res = await http().post('/api/viewings').send(booking()).expect(409);
        expect(res.body).toEqual(open.body);
      }
    });

    it('bot để lại số của khách cũ: chỉ trả lại điều vừa gõ, mã và người phụ trách', async () => {
      const lead = await victim();
      const res = await http().post('/api/leads/intake').set('X-Webhook-Secret', SECRET)
        .send({ name: 'Người lạ', phone: '+84 900 000 001', needs: 'căn 2PN', source: 'telegram', chatId: '9' }).expect(201);
      expect(res.body).toEqual({
        lead: { id: lead.id, name: 'Người lạ', phone: '0900000001', needs: 'căn 2PN', assignedUserId: an.id },
        created: false, reopened: false,
      });
    });

    it('khách cũ chưa có email: thư đi tới địa chỉ vừa gõ nên không mang tên, nhu cầu, ngân sách đã lưu', async () => {
      await victim({ email: null });
      await http().post('/api/viewings').send(booking()).expect(201);
      const payload = (webhookPost.mock.calls[0] as unknown[])[1];
      expect(payload).toMatchObject({ email: 'nguoila@example.test', name: 'Người lạ', needs: '', budget: 1000000000 });
      expect(JSON.stringify(payload)).not.toMatch(secretText);
    });

    it('khách cũ đã có email: thư vẫn đi tới địa chỉ đã lưu, không tới địa chỉ vừa gõ', async () => {
      await victim();
      await http().post('/api/viewings').send(booking()).expect(201);
      expect((webhookPost.mock.calls[0] as unknown[])[1]).toMatchObject({ email: SECRETS.email, name: SECRETS.name });
    });

    it('nhận cách viết "+84 0905 123 456" và (090) 000-0001', async () => {
      await http().post('/api/viewings').send(booking({ phone: '+84 0900 000 001' })).expect(201);
      await http().post('/api/viewings').send(booking({ phone: '(090) 000-0001', viewingTime: slotIso(12) })).expect(409);
      await http().post('/api/viewings').send(booking({ phone: '1234 5678 9012 3456 7', viewingTime: slotIso(12) })).expect(400);
      expect(await repo(Lead).count()).toBe(1);
    });
  });

  describe('chuẩn hoá số điện thoại', () => {
    const SAMPLES = ['84905123456', '0084905123456', '+840905123456', '+84 0905 123 456', '0084 0905.123.456', '840905123456',
      '0905123456', '(090) 512-3456', '842838221234', '0841234567', '841234567', '8412345678', '38221234', '85212345678', '123456789012345'];

    it('SQL và JavaScript ra cùng kết quả với mọi mẫu', async () => {
      for (const phone of SAMPLES) {
        const [row] = await db.query(
          `SELECT ${NORMALIZED_PHONE_SQL} AS key FROM (SELECT $1::text AS phone, NULL::text AS phone_normalized) l`, [phone]);
        expect([phone, row.key]).toEqual([phone, normalizePhone(phone)]);
      }
    });

    it('12 yêu cầu cùng lúc với nhiều cách viết chỉ tạo một khách', async () => {
      const forms = ['84905123456', '0084905123456', '+840905123456', '+84 0905 123 456', '0905123456', '840905123456'];
      const results = await Promise.all(
        [...forms, ...forms].map((phone) => intake.create({ name: 'Khách', phone, source: 'telegram' })));
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(await repo(Lead).count()).toBe(1);
    });

    it('fe-33-intake.sql và ra-soat-v050.sql: ghi lại số viết kiểu cũ, chừa số trùng khách khác, báo trùng, chạy lặp được', async () => {
      const save = (phone: string, phoneNormalized: string | null) =>
        repo(Lead).save(repo(Lead).create({ name: 'K', phone, phoneNormalized, status: 'CONSULTING' }));
      const alone = await save('84905123456', '84905123456');
      const collided = await save('0084911111111', '0084911111111');
      const holder = await save('0911111111', '0911111111');
      const missing = await save('+84 0922 222 222', null);
      const landline = await save('38221234', '38221234');
      const broken = await save('không có', null);
      const fe33 = readFileSync(resolve('sql/fe-33-intake.sql'), 'utf8');
      const sql = readFileSync(resolve('sql/ra-soat-v050.sql'), 'utf8');
      // Chạy qua một kết nối để đọc được câu SELECT báo trùng
      const runner = db.createQueryRunner();
      try {
        await runner.query(fe33);
        for (let i = 0; i < 2; i++) {
          await runner.query(sql);
          const report = sql.slice(sql.indexOf('SELECT pg_temp.ra_soat_sdt(COALESCE(phone_normalized, phone)) AS so_trung'));
          expect(await runner.query(report.slice(0, report.indexOf(';')))).toEqual([
            { so_trung: '0911111111', ma_khach: [collided.id, holder.id] },
          ]);
          const stored = await repo(Lead).find({ order: { id: 'ASC' } });
          expect(stored.map((l) => [l.id, l.phoneNormalized])).toEqual([
            [alone.id, '0905123456'], [collided.id, '0084911111111'], [holder.id, '0911111111'],
            [missing.id, '0922222222'], [landline.id, '38221234'], [broken.id, null],
          ]);
        }
      } finally {
        await runner.release();
      }
      // Số chưa ghi lại được vẫn nhận ra khách: chọn hồ sơ cũ nhất
      expect(await intake.lookup('0911111111', manager)).toMatchObject({ id: collided.id });
    });
  });

  describe('khách cũ đặt lịch mới', () => {
    const reload = (id: number) => repo(Lead).findOneByOrFail({ id });

    it('giữ sale cũ và tính lại hạn 2 giờ làm việc; quá hạn thì luồng 2 nhắc được', async () => {
      const lead = await victim({ status: 'VIEWED' });
      await http().post('/api/viewings').send(booking()).expect(201);
      const saved = await reload(lead.id);
      expect(saved).toMatchObject({ status: 'NEW', assignedUserId: an.id, firstResponseAt: null });
      expect(Date.now() - saved.assignedAt!.getTime()).toBeLessThan(60000);
      expect(saved.responseDueAt).toEqual(responseDeadline(saved.assignedAt!));
      expect(await events(lead.id, 'LEAD_REASSIGNED')).toHaveLength(0);
      await repo(Lead).update(lead.id, { responseDueAt: new Date(Date.now() - 1000) });
      const due = (await db.query(FOLLOWUP_SELECTOR_SQL)) as { type: string; lead_id: number }[];
      expect(due.filter((t) => t.type === 'STAFF_NUDGE').map((t) => t.lead_id)).toEqual([lead.id]);
    });

    it.each([
      ['tạm ngừng nhận khách', { acceptingLeads: false }],
      ['đã bị khoá', { active: false }],
    ])('sale cũ %s thì khách chuyển cho người kế tiếp', async (_name, patch) => {
      const lead = await victim();
      await repo(User).update(an.id, patch);
      await http().post('/api/viewings').send(booking()).expect(201);
      expect((await reload(lead.id)).assignedUserId).toBe(binh.id);
      expect((await events(lead.id, 'LEAD_REASSIGNED'))[0].note).toContain(`${an.id} -> ${binh.id}`);
      expect((webhookPost.mock.calls[0] as any[])[1].assignedUserId).toBe(binh.id);
    });

    it('chuyển người thì bỏ qua sale bận giờ đó', async () => {
      const lead = await victim();
      const chi = await repo(User).save(repo(User).create({ name: 'Chi', email: 'chi@example.test', role: 'SALE', passwordHash: 'x' }));
      await repo(User).update(an.id, { active: false });
      const other = await repo(Lead).save(repo(Lead).create({ name: 'K', phone: '0911111111', status: 'CONFIRMED', assignedUserId: binh.id }));
      await repo(Viewing).save({ leadId: other.id, propertyId: house2.id, viewingTime: new Date(slotIso(0)), status: 'NEW' });
      await http().post('/api/viewings').send(booking()).expect(201);
      expect((await reload(lead.id)).assignedUserId).toBe(chi.id);
    });

    it('hai lượt đặt cùng lúc của khách cũ có sale bị khoá: một buổi xem, một lần chuyển người', async () => {
      const lead = await victim();
      await repo(User).update(an.id, { active: false });
      const results = await Promise.all([
        http().post('/api/viewings').send(booking()),
        http().post('/api/viewings').send(booking({ propertyId: house2.id, viewingTime: slotIso(12) })),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await repo(Viewing).countBy({ leadId: lead.id })).toBe(1);
      expect(await events(lead.id, 'LEAD_REASSIGNED')).toHaveLength(1);
    });
  });

  it('không chia hay giao khách cho tài khoản đã khoá, kể cả quản lý', async () => {
    await repo(User).update(an.id, { active: false });
    const first = await intake.create({ name: 'K', phone: '0911111111', source: 'telegram' });
    expect(first.lead.assignedUserId).toBe(binh.id);
    await expect(intake.reassign(first.lead.id, { assignedUserId: an.id }, manager)).rejects.toThrow(/không tồn tại hoặc đang ngừng/);
    await repo(User).update(binh.id, { active: false });
    expect((await intake.create({ name: 'K', phone: '0922222222', source: 'telegram' })).lead.assignedUserId).toBe(manager.id);
    await repo(User).update(manager.id, { active: false });
    await expect(intake.create({ name: 'K', phone: '0933333333', source: 'telegram' })).rejects.toThrow('Chưa có sale');
  });

  describe('chuyển người phụ trách', () => {
    it('báo người mới kèm khách, số, lý do, hạn và link hồ sơ; chọn lại cùng người hoặc bị từ chối thì không báo', async () => {
      const lead = await victim();
      await intake.reassign(lead.id, { assignedUserId: an.id }, manager);
      await expect(intake.reassign(lead.id, { assignedUserId: 999 }, manager)).rejects.toThrow();
      expect(notifyStaff).not.toHaveBeenCalled();
      const moved = await intake.reassign(lead.id, { assignedUserId: binh.id, note: 'An nghỉ phép' }, manager);
      expect(notifyStaff).toHaveBeenCalledTimes(1);
      const sent = notifyStaff.mock.calls[0][0];
      expect(sent).toMatchObject({ assigneeId: binh.id, leadId: lead.id });
      expect(sent.fields.map((f: { value: string }) => f.value)).toEqual(expect.arrayContaining([SECRETS.name, '0900000001', 'An nghỉ phép']));
      expect(sent.actions[0].url).toMatch(new RegExp(`/admin/leads/${lead.id}$`));
      expect(moved.assignedUserId).toBe(binh.id);
    });

    it('n8n lỗi không làm hỏng việc chuyển', async () => {
      const lead = await victim();
      notifyStaff.mockResolvedValueOnce(false);
      expect((await intake.reassign(lead.id, { assignedUserId: binh.id }, manager)).assignedUserId).toBe(binh.id);
    });
  });

  describe('mở lại khách', () => {
    const lost = (extra: Partial<Lead> = {}) => victim({ status: 'LOST', lostReason: 'PRICE_TOO_HIGH', ...extra });
    const post = async (id: number, who: AuthUser, body: object = {}) =>
      http().post(`/api/leads/${id}/reopen`).auth(await bearer(who), { type: 'bearer' }).send(body);

    it('người phụ trách mở lại: CONSULTING, bỏ lý do, hạn mới, sự kiện có người làm', async () => {
      const lead = await lost();
      const res = await post(lead.id, an, { note: 'Khách gọi lại' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'CONSULTING', lostReason: null, assignedUserId: an.id, firstResponseAt: null });
      const [event] = await events(lead.id, 'LEAD_REOPENED');
      expect(event).toMatchObject({ actorUserId: an.id });
      expect(event.note).toContain('Khách gọi lại');
      expect(notifyStaff).not.toHaveBeenCalled();
    });

    it('sale khác 403, khách chưa đóng 409, chưa đăng nhập 401, sale không được chọn người', async () => {
      const lead = await lost();
      expect((await post(lead.id, binh)).status).toBe(403);
      expect((await post(lead.id, an, { assignedUserId: binh.id })).status).toBe(403);
      await http().post(`/api/leads/${lead.id}/reopen`).send({}).expect(401);
      await repo(Lead).update(lead.id, { status: 'VIEWED' });
      expect((await post(lead.id, an)).status).toBe(409);
      expect(await events(lead.id, 'LEAD_REOPENED')).toHaveLength(0);
    });

    it('sale cũ bị khoá: quản lý mở lại thì chia theo lượt, hoặc giao đúng người được chọn, và báo người đó', async () => {
      await repo(User).update(an.id, { active: false });
      const first = await lost();
      expect((await post(first.id, manager)).body.assignedUserId).toBe(binh.id);
      expect(notifyStaff.mock.calls[0][0].assigneeId).toBe(binh.id);
      const second = await lost({ phone: '0911111111', phoneNormalized: '0911111111' });
      expect((await post(second.id, manager, { assignedUserId: manager.id })).body.assignedUserId).toBe(manager.id);
      const third = await lost({ phone: '0922222222', phoneNormalized: '0922222222' });
      expect((await post(third.id, manager, { assignedUserId: an.id })).status).toBe(400);
      expect((await repo(Lead).findOneByOrFail({ id: third.id })).status).toBe('LOST');
    });

    it('sale tạm ngừng nhận khách mới vẫn giữ khách mình tự mở lại', async () => {
      const lead = await lost();
      await repo(User).update(an.id, { acceptingLeads: false });
      expect((await post(lead.id, an)).body.assignedUserId).toBe(an.id);
    });

    it('hai người bấm cùng lúc chỉ mở một lần', async () => {
      const lead = await lost();
      const results = await Promise.all([post(lead.id, an), post(lead.id, manager), post(lead.id, an)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      expect(await events(lead.id, 'LEAD_REOPENED')).toHaveLength(1);
    });
  });

  describe('sửa thông tin khách', () => {
    const patch = async (id: number, who: AuthUser, body: object) =>
      http().patch(`/api/leads/${id}`).auth(await bearer(who), { type: 'bearer' }).send(body);

    it('ghi các ô đã đổi cũ -> mới, che email và số; không tính là sale phản hồi hay có hoạt động', async () => {
      const lead = await victim({ firstResponseAt: null });
      const [before] = await db.query(`${LADDER_SNAPSHOT_SQL} WHERE l.id = $1`, [lead.id]);
      const res = await patch(lead.id, manager, {
        name: 'Tên Mới', phone: '+84 0911 111 111', email: 'Moi@Example.test', budget: 5000000000, needs: 'Gọi 0988 777 666 nhé',
      });
      expect(res.status).toBe(200);
      expect(await repo(Lead).findOneByOrFail({ id: lead.id })).toMatchObject({
        name: 'Tên Mới', phone: '0911111111', phoneNormalized: '0911111111', email: 'moi@example.test',
        budget: '5000000000', needs: 'Gọi 0988 777 666 nhé', firstResponseAt: null, status: 'CONSULTING',
      });
      const [event] = await events(lead.id, 'LEAD_UPDATED');
      expect(event.actorUserId).toBe(manager.id);
      expect(event.note).toContain('Tên: Nguyễn Văn Bí Mật -> Tên Mới');
      expect(event.note).toContain('0900***001 -> 0911***111');
      expect(event.note).toContain('bi***@example.test -> mo***@example.test');
      expect(event.note).not.toMatch(/0911111111|0900000001|bimat@|moi@|0988/);
      const [after] = await db.query(`${LADDER_SNAPSHOT_SQL} WHERE l.id = $1`, [lead.id]);
      expect(after.activity_at).toEqual(before.activity_at);
    });

    it('chỉ sửa ô được gửi; xoá được email, ngân sách, nhu cầu; gửi lại giá trị cũ thì không ghi sự kiện', async () => {
      const lead = await victim();
      expect((await patch(lead.id, an, { name: SECRETS.name, phone: '090 000 0001', email: 'BIMAT@example.test' })).status).toBe(200);
      expect((await patch(lead.id, an, {})).status).toBe(200);
      expect(await events(lead.id, 'LEAD_UPDATED')).toHaveLength(0);
      expect((await patch(lead.id, an, { email: '', budget: null, needs: null })).status).toBe(200);
      expect(await repo(Lead).findOneByOrFail({ id: lead.id })).toMatchObject({ name: SECRETS.name, email: null, budget: null, needs: null });
      for (const bad of [{ name: '' }, { name: null }, { phone: null }, { phone: '12' }, { email: 'sai' }, { budget: -1 }]) {
        expect([bad, (await patch(lead.id, manager, bad)).status]).toEqual([bad, 400]);
      }
    });

    it('quyền: sale khác 403, sale phụ trách không đổi được số điện thoại', async () => {
      const lead = await victim();
      expect((await patch(lead.id, binh, { name: 'X' })).status).toBe(403);
      await expect(intake.updateInfo(lead.id, { phone: '0911111111' }, an)).rejects.toThrow(ForbiddenException);
      expect(await events(lead.id, 'LEAD_UPDATED')).toHaveLength(0);
    });

    it('đổi email thì rút quyền nhận thư chăm sóc của địa chỉ cũ', async () => {
      const lead = await victim({ careEmailConsent: true, careEmailConsentEmail: SECRETS.email, careEmailConsentAt: new Date() });
      await patch(lead.id, an, { name: 'Tên Mới' });
      expect((await repo(Lead).findOneByOrFail({ id: lead.id })).careEmailConsent).toBe(true);
      await patch(lead.id, an, { email: 'moi@example.test' });
      const saved = await repo(Lead).findOneByOrFail({ id: lead.id });
      expect(saved.careEmailConsent).toBe(false);
      expect(saved.careEmailRevokedAt).toBeInstanceOf(Date);
      expect(await events(lead.id, 'CARE_EMAIL_CONSENT_REVOKED')).toHaveLength(1);
    });

    it.each(['PENDING_APPROVAL', 'SENT', 'SIGNED'])('hợp đồng %s: chặn tên, email, số; vẫn sửa được ngân sách và nhu cầu', async (status) => {
      const lead = await victim({ status: 'DEPOSIT' });
      await contract(lead.id, status);
      for (const body of [{ name: 'X' }, { email: 'x@example.test' }, { phone: '0911111111' }]) {
        const res = await patch(lead.id, manager, body);
        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/Hợp đồng #\d+/);
      }
      expect((await patch(lead.id, manager, { name: SECRETS.name, budget: 1, needs: 'mới' })).status).toBe(200);
    });

    it.each(['REJECTED', 'EXPIRED', 'CANCELLED'])('hợp đồng %s đã kết thúc: sửa được', async (status) => {
      const lead = await victim();
      await contract(lead.id, status);
      expect((await patch(lead.id, manager, { name: 'X', phone: '0911111111' })).status).toBe(200);
    });

    it('số đang thuộc khách khác thì 409, kể cả khi viết kiểu khác', async () => {
      const lead = await victim();
      await victim({ phone: '84911111111', phoneNormalized: '84911111111' });
      await expect(intake.updateInfo(lead.id, { phone: '0911111111' }, manager)).rejects.toThrow(ConflictException);
    });

    it('hai khách cùng đổi sang một số, và khách mới vừa để lại số đó: chỉ một hồ sơ giữ số', async () => {
      const a = await victim();
      const b = await victim({ phone: '0900000002', phoneNormalized: '0900000002' });
      const results = await Promise.allSettled([
        intake.updateInfo(a.id, { phone: '0911111111' }, manager),
        intake.updateInfo(b.id, { phone: '+84911111111' }, manager),
        intake.create({ name: 'Khách mới', phone: '84911111111', source: 'telegram' }),
      ]);
      expect(results.slice(0, 2).filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(1);
      expect(await repo(Lead).countBy({ phoneNormalized: '0911111111' })).toBe(1);
    });
  });

  it('khách đang mở nhắn lại bot: ghi vào lịch sử, tính là có hoạt động, không tính sale đã phản hồi, không đổi hạn', async () => {
    const lead = await victim({ firstResponseAt: null });
    const [before] = await db.query(`${LADDER_SNAPSHOT_SQL} WHERE l.id = $1`, [lead.id]);
    await intake.create({ name: 'Bình', phone: '0900000001', needs: 'Muốn xem căn 3PN', source: 'telegram' });
    await intake.create({ name: 'Bình', phone: '0900000001', source: 'telegram' });
    const notes = await events(lead.id, 'NOTE_ADDED');
    expect(notes.map((n) => [n.note, n.actorUserId])).toEqual([
      ['Khách liên hệ lại (telegram): Muốn xem căn 3PN', null],
      ['Khách liên hệ lại (telegram)', null],
    ]);
    const saved = await repo(Lead).findOneByOrFail({ id: lead.id });
    expect(saved).toMatchObject({ firstResponseAt: null, assignedUserId: an.id, assignedAt: lead.assignedAt, responseDueAt: lead.responseDueAt });
    const [after] = await db.query(`${LADDER_SNAPSHOT_SQL} WHERE l.id = $1`, [lead.id]);
    expect(after.activity_at.getTime()).toBeGreaterThan(before.activity_at.getTime());
  });

  it('chấm được điểm mà thư khách không gửi được: lưu điểm, vẫn FAILED và giữ lý do', async () => {
    const lead = await victim({ automationStatus: 'FAILED', automationError: 'SMTP lỗi' });
    await leads.updateAiResult(lead.id, { score: 60, level: 'WARM', emailSent: false });
    expect(await leads.findOne(lead.id)).toMatchObject({ score: 60, automationStatus: 'FAILED', automationError: 'SMTP lỗi' });
    await leads.updateAiResult(lead.id, { score: 60, level: 'WARM', emailSent: true });
    expect((await leads.findOne(lead.id)).automationStatus).toBe('COMPLETED');
  });

  it('GET /chat-logs/owner: đúng người phụ trách của chat, chỉ trả mã; chưa gắn hoặc đã khoá thì null', async () => {
    const lead = await victim();
    const owner = (chatId: string) => http().get('/api/chat-logs/owner').query({ chatId }).set('X-Webhook-Secret', SECRET);
    await http().get('/api/chat-logs/owner?chatId=9').expect(401);
    await repo(ChatLog).save({ chatId: '9', route: 'AGENT', question: 'q', reply: 'r', leadId: lead.id });
    await repo(ChatLog).save({ chatId: '9', route: 'AGENT', question: 'q', reply: 'r', leadId: null });
    await owner('9').expect(200, { leadId: lead.id, assignedUserId: an.id });
    await owner('8').expect(200, { leadId: null, assignedUserId: null });
    await repo(User).update(an.id, { active: false });
    await owner('9').expect(200, { leadId: lead.id, assignedUserId: null });
  });

  // Chạy đúng câu SQL trong tệp luồng 6
  describe('bot tra lịch đã đặt', () => {
    const wf = JSON.parse(readFileSync(resolve('../n8n-workflows/luong-6-telegram-agent.json'), 'utf8'));
    const query: string = wf.nodes.find((n: { name: string }) => n.name === 'Tra cứu lịch đã đặt').parameters.query;
    const ask = (chatId: string, email: string, phone: string) => db.query(query, [chatId, email, phone]);

    it('chỉ trả lịch khi chat đã gắn với khách và đúng email, số', async () => {
      const lead = await victim({ phone: '84900000001' });
      await repo(Viewing).save({ leadId: lead.id, propertyId: house.id, viewingTime: new Date(), status: 'NEW' });
      expect(await ask('9', SECRETS.email, '0900000001')).toEqual([]);
      await repo(ChatLog).save({ chatId: '9', route: 'AGENT', question: 'q', reply: 'r', leadId: lead.id });
      for (const phone of ['0900000001', '+84 900 000 001', '0084900000001']) {
        expect(await ask('9', ' BIMAT@example.test ', phone)).toHaveLength(1);
      }
      expect(await ask('8', SECRETS.email, '0900000001')).toEqual([]);
      expect(await ask('9', 'khac@example.test', '0900000001')).toEqual([]);
      expect(await ask('9', SECRETS.email, '0900000002')).toEqual([]);
    });

    it('trạng thái lấy theo buổi xem trước, theo khách chỉ khi buổi còn mở; luôn là tiếng Việt', async () => {
      const lead = await victim({ status: 'CONFIRMED' });
      await repo(ChatLog).save({ chatId: '9', route: 'AGENT', question: 'q', reply: 'r', leadId: lead.id });
      const view = await repo(Viewing).save({ leadId: lead.id, propertyId: house.id, viewingTime: new Date(), status: 'NEW' });
      const status = async (viewing: string, leadStatus: string) => {
        await repo(Viewing).update(view.id, { status: viewing });
        await repo(Lead).update(lead.id, { status: leadStatus });
        return (await ask('9', SECRETS.email, '0900000001'))[0].status as string;
      };
      expect(await status('NEW', 'NEW')).toBe('Đang chờ nhân viên xác nhận');
      expect(await status('NEW', 'CONFIRMED')).toBe('Đã chốt lịch');
      expect(await status('CANCELLED', 'CONSULTING')).toBe('Đã huỷ');
      expect(await status('CANCELLED', 'CONFIRMED')).toBe('Đã huỷ');
      expect(await status('ATTENDED', 'LOST')).toBe('Đã xem nhà');
      expect(await status('NO_SHOW', 'CONSULTING')).toBe('Khách không đến xem');
      expect(await status('NEW', 'CONSULTING')).not.toMatch(/[A-Z]{3}/);
    });
  });
});
