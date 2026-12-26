import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DataSource, EntityManager } from 'typeorm';
import { ChatLog } from '../chat-logs/chat-log.entity';
import { DeliveryAction } from '../delivery/delivery-action.entity';
import { DeliveryActionsService } from '../delivery/delivery-actions.service';
import { Feedback } from '../feedback/entities/feedback.entity';
import { FollowupTask } from '../followups/followup-task.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Lead } from '../leads/entities/lead.entity';
import { LeadsService } from '../leads/leads.service';
import { Property } from '../properties/entities/property.entity';
import { PropertiesService } from '../properties/properties.service';
import { User } from '../users/entities/user.entity';
import { ViewingRescheduleTask } from '../viewings/entities/viewing-reschedule-task.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { ContractArchiveService } from './archive/contract-archive.service';
import { ContractsService } from './contracts.service';
import { Contract } from './entities/contract.entity';

// Rà soát trước v0.5.0: vòng đời hợp đồng, căn và khách. Chỉ chạy trên PostgreSQL tạm localhost:55433/fe33_test.
const databaseUrl = process.env.FE33_TEST_DATABASE_URL;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const manager = { id: 2, name: 'Trần Quản Lý', role: 'MANAGER', email: 'm@example.test' } as any;
const sale = { id: 1, name: 'Sale', role: 'SALE', email: 's@example.test' } as any;
const signature = 'data:image/png;base64,AAA';

(databaseUrl ? describe : describe.skip)('Rà soát hợp đồng (PostgreSQL)', () => {
  let db: DataSource;
  let contracts: any;
  let properties: any;
  let dir: string;
  const previousDir = process.env.CONTRACT_ARCHIVE_DIR;
  const n8n = {
    callWebhook: jest.fn(),
    resume: jest.fn(),
    notifyStaff: jest.fn(),
    notifyCustomer: jest.fn(),
  };

  beforeAll(async () => {
    const target = new URL(databaseUrl!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '55433' || target.pathname !== '/fe33_test') {
      throw new Error('Chỉ được chạy trên localhost:55433/fe33_test');
    }
    db = new DataSource({
      type: 'postgres', url: databaseUrl, synchronize: true,
      entities: [Contract, Lead, LeadEvent, User, Property, Viewing, ViewingRescheduleTask, ChatLog, Feedback, FollowupTask, DeliveryAction],
    });
    await db.initialize();
    const leads = new LeadsService(db.getRepository(Lead), db.getRepository(LeadEvent), db.getRepository(Viewing), db.getRepository(Property), n8n as any);
    contracts = new (ContractsService as any)(
      db.getRepository(Contract), db.getRepository(Lead), db.getRepository(Viewing), db.getRepository(Property),
      leads, n8n, new ContractArchiveService(db.getRepository(Contract)), new DeliveryActionsService(db),
    );
    properties = new (PropertiesService as any)(db.getRepository(Property), n8n);
  });
  afterAll(async () => {
    if (previousDir === undefined) delete process.env.CONTRACT_ARCHIVE_DIR;
    else process.env.CONTRACT_ARCHIVE_DIR = previousDir;
    if (db?.isInitialized) await db.destroy();
  });
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ra-soat-hd-'));
    process.env.CONTRACT_ARCHIVE_DIR = dir;
    jest.resetAllMocks();
    n8n.callWebhook.mockResolvedValue(undefined);
    n8n.resume.mockResolvedValue(undefined);
    n8n.notifyStaff.mockResolvedValue(true);
    n8n.notifyCustomer.mockResolvedValue(true);
    await db.query('TRUNCATE delivery_actions, contracts, viewing_reschedule_tasks, viewings, lead_events, leads, properties RESTART IDENTITY CASCADE');
    await db.query(`INSERT INTO leads (name, phone, email, status, assigned_user_id) VALUES ('Lan', '0900000001', 'lan@example.test', 'VIEWED', 1)`);
    await db.query(`INSERT INTO properties (name, address, price, area, type, status) VALUES
      ('Nhà A', '1 Lê Lợi', 3000000000, 80, 'TOWNHOUSE', 'AVAILABLE'), ('Nhà B', '2 Lê Lợi', 4000000000, 90, 'TOWNHOUSE', 'AVAILABLE')`);
    await db.query(`INSERT INTO viewings (lead_id, property_id, viewing_time, status) VALUES
      (1, 1, now() - interval '2 days', 'ATTENDED'), (1, 2, now() - interval '1 day', 'ATTENDED')`);
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  const draft = (n: number) => ({ title: 'HĐ', content: 'Nội dung', aiReview: '{}', resumeUrl: `http://n8n:5678/webhook-waiting/${n}` });
  const contractRow = async (id = 1) => (await db.query('SELECT * FROM contracts WHERE id = $1', [id]))[0];
  const leadRow = async (id = 1) => (await db.query('SELECT * FROM leads WHERE id = $1', [id]))[0];
  const propertyRow = async (id = 1) => (await db.query('SELECT * FROM properties WHERE id = $1', [id]))[0];
  const events = async (leadId = 1): Promise<string[]> =>
    (await db.query('SELECT type FROM lead_events WHERE lead_id = $1 ORDER BY id', [leadId])).map((e: any) => e.type);
  const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });
  const outcome = (results: PromiseSettledResult<any>[]) => results.map((r) => (r.status === 'fulfilled' ? 'ok' : r.reason?.status)).sort();
  // Đổi mốc giờ mà không để cột updated_at tự nhảy
  const set = (sql: string, id = 1) => db.query(`UPDATE contracts SET ${sql} WHERE id = $1`, [id]);

  const pending = async () => {
    const c = await contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId: 1 }, sale);
    await contracts.saveDraft(c.id, draft(1));
    return c.id as number;
  };
  const sent = async () => {
    const id = await pending();
    const { token } = await contracts.issueToken(id);
    return { id, token };
  };
  const signed = async (deposit = false) => {
    const { id, token } = await sent();
    await contracts.sign(token, { signerName: 'Lan', signature, agree: true }, '127.0.0.1');
    if (deposit) await contracts.markDepositReceived(id, manager);
    return { id, token };
  };
  const expectReleased = async (status: string) => {
    expect((await contractRow()).status).toBe(status);
    expect((await leadRow()).status).toBe('VIEWED');
    expect((await propertyRow()).status).toBe('AVAILABLE');
  };

  describe('1. hết hạn chỉ khi đã tới hạn', () => {
    it('hợp đồng đã gửi, link còn hạn: 409 và không đổi gì', async () => {
      const { id } = await sent();
      await expect(contracts.markExpired(id)).rejects.toMatchObject({ status: 409 });
      expect((await contractRow()).status).toBe('SENT');
      expect((await propertyRow()).status).toBe('RESERVED');
      expect(await contracts.getL3State(id)).toMatchObject({ shouldExpire: false, remindDue: false, canRemind: true, isClosed: false });
    });

    it('chờ duyệt chưa đủ 48 giờ: 409; đủ 48 giờ thì đóng, trả khách và căn', async () => {
      const id = await pending();
      await expect(contracts.markExpired(id)).rejects.toMatchObject({ status: 409 });
      await set(`approval_due_at = now() - interval '1 second'`);
      expect(await contracts.getL3State(id)).toMatchObject({ shouldExpire: true });
      expect(await contracts.markExpired(id, 'Quá 48 giờ chưa được duyệt')).toMatchObject({ status: 'EXPIRED', assigneeId: 1 });
      await expectReleased('EXPIRED');
    });

    it('link ký hết hạn: đóng được; hợp đồng cũ chưa có approval_due_at tính theo updated_at', async () => {
      const { id } = await sent();
      await set(`expires_at = now() - interval '1 second'`);
      await contracts.markExpired(id);
      await expectReleased('EXPIRED');
      await db.query(`UPDATE contracts SET status = 'PENDING_APPROVAL', approval_due_at = NULL, updated_at = now() - interval '47 hours'`);
      await expect(contracts.markExpired(id)).rejects.toMatchObject({ status: 409 });
    });

    it('l3-state báo tới lúc nhắc ký sau 48 giờ và cho biết sale phụ trách hiện tại', async () => {
      const { id } = await sent();
      await set(`expires_at = now() + interval '5 days' - interval '1 minute'`);
      await db.query('UPDATE leads SET assigned_user_id = 9');
      expect(await contracts.getL3State(id)).toMatchObject({ remindDue: true, assigneeId: 9 });
    });
  });

  describe('3. lần chạy n8n đã mất', () => {
    it.each([404, 409, 410])('duyệt khi resume trả %i: backend phát link và nhờ gửi thư cho khách', async (status) => {
      const id = await pending();
      n8n.resume.mockRejectedValue(httpError(status));
      const res = await contracts.approve(id, manager);
      const row = await contractRow();
      expect(row).toMatchObject({ status: 'SENT', approved_by: 'Trần Quản Lý', resume_url: null });
      expect(res).toMatchObject({ ok: true, emailSent: true, signUrl: expect.stringContaining(`/ky/${row.sign_token}`) });
      expect(n8n.notifyCustomer).toHaveBeenCalledWith(expect.objectContaining({ to: 'lan@example.test', action: expect.objectContaining({ url: res.signUrl }) }));
    });

    it('không gửi được thư, hoặc khách không có email: trả emailSent=false để quản lý tự gửi link', async () => {
      const id = await pending();
      n8n.resume.mockRejectedValue(httpError(404));
      n8n.notifyCustomer.mockResolvedValue(false);
      expect(await contracts.approve(id, manager)).toMatchObject({ emailSent: false, signUrl: expect.stringContaining('/ky/') });
      await contracts.reject(id, 'Làm lại', manager);
      await db.query('UPDATE leads SET email = NULL');
      n8n.resume.mockClear();
      n8n.notifyCustomer.mockClear();
      const second = await contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId: 1 }, sale);
      await contracts.saveDraft(second.id, draft(2));
      expect(await contracts.approve(second.id, manager)).toMatchObject({ emailSent: false, signUrl: expect.stringContaining('/ky/') });
      expect(n8n.resume).not.toHaveBeenCalled();
      expect(n8n.notifyCustomer).not.toHaveBeenCalled();
    });

    it('từ chối khi lần chạy đã mất: backend tự từ chối và báo sale phụ trách', async () => {
      const id = await pending();
      n8n.resume.mockRejectedValue(httpError(404));
      await contracts.reject(id, 'Sai giá', manager);
      await expectReleased('REJECTED');
      expect((await contractRow()).reject_reason).toBe('Sai giá (bởi Trần Quản Lý)');
      expect(n8n.notifyStaff).toHaveBeenCalledWith(expect.objectContaining({ assigneeId: 1 }));
    });

    it('lưu nháp lặp lại cùng resumeUrl không lỗi; của lần chạy khác thì bị từ chối', async () => {
      const id = await pending();
      await expect(contracts.saveDraft(id, draft(1))).resolves.toMatchObject({ status: 'PENDING_APPROVAL' });
      await expect(contracts.saveDraft(id, draft(2))).rejects.toMatchObject({ status: 400 });
      expect((await events()).filter((t) => t === 'CONTRACT_DRAFTED')).toHaveLength(1);
    });

    it('ký khi lần chạy đã mất: backend tự lưu PDF, gửi thư kèm link bản hợp đồng và báo sale, quản lý; gọi lại không gửi lặp', async () => {
      const id = await pending();
      n8n.resume.mockRejectedValue(httpError(404));
      const { signUrl } = await contracts.approve(id, manager);
      n8n.notifyCustomer.mockClear();
      const token = signUrl.split('/').pop();
      await contracts.sign(token, { signerName: 'Lan', signature, agree: true }, '127.0.0.1');
      expect(await contractRow()).toMatchObject({ status: 'SIGNED', signed_file_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
      expect(n8n.notifyCustomer).toHaveBeenCalledWith(expect.objectContaining({ action: expect.objectContaining({ url: expect.stringContaining(`/hop-dong/${token}`) }) }));
      expect(n8n.notifyStaff.mock.calls.map((c) => c[0].assigneeId).sort()).toEqual([0, 1]);
      await contracts.finishSigned(id);
      expect(n8n.notifyCustomer).toHaveBeenCalledTimes(1);
      expect(n8n.notifyStaff).toHaveBeenCalledTimes(2);
    });

    describe('lượt quét', () => {
      it('đóng hợp đồng quá hạn, trả khách và căn, báo sale đúng một lần dù hai máy cùng quét', async () => {
        const { id } = await sent();
        await set(`expires_at = now() - interval '1 minute'`);
        const [a, b] = await Promise.all([contracts.expireOverdue(), contracts.expireOverdue()]);
        expect([...a, ...b]).toEqual([id]);
        await expectReleased('EXPIRED');
        expect((await events()).filter((t) => t === 'CONTRACT_EXPIRED')).toHaveLength(1);
        expect(n8n.notifyStaff).toHaveBeenCalledTimes(1);
        expect(n8n.notifyStaff).toHaveBeenCalledWith(expect.objectContaining({ assigneeId: 1, leadId: 1 }));
      });

      it('chờ duyệt: 48 đến 49 giờ để luồng 3 tự đóng, quá 49 giờ mới quét', async () => {
        await pending();
        await set(`approval_due_at = now() - interval '30 minutes'`);
        expect(await contracts.expireOverdue()).toEqual([]);
        await set(`approval_due_at = now() - interval '61 minutes'`);
        expect(await contracts.expireOverdue()).toEqual([1]);
        await expectReleased('EXPIRED');
      });

      it('kẹt ở bước soạn quá 24 giờ thì đóng; mới soạn hoặc link còn hạn thì không', async () => {
        const c = await contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId: 1 }, sale);
        expect(await contracts.expireOverdue()).toEqual([]);
        await set(`updated_at = now() - interval '25 hours'`, c.id);
        expect(await contracts.expireOverdue()).toEqual([1]);
        await expectReleased('EXPIRED');
        await sent();
        expect(await contracts.expireOverdue()).toEqual([]);
      });
    });
  });

  describe('9. tên người duyệt', () => {
    it('hợp đồng không chờ duyệt thì không ghi đè tên người duyệt', async () => {
      const { id } = await sent();
      await set(`approved_by = 'Người duyệt thật'`);
      await expect(contracts.approve(id, manager)).rejects.toMatchObject({ status: 400 });
      expect((await contractRow()).approved_by).toBe('Người duyệt thật');
    });

    it('n8n lỗi tạm thời: báo 502, xoá tên vừa ghi và không đổi hạn duyệt', async () => {
      const id = await pending();
      const before = await contractRow();
      n8n.resume.mockRejectedValue(httpError(500));
      await expect(contracts.approve(id, manager)).rejects.toMatchObject({ status: 502 });
      const after = await contractRow();
      expect(after).toMatchObject({ status: 'PENDING_APPROVAL', approved_by: null });
      expect(after.approval_due_at).toEqual(before.approval_due_at);
      expect(after.updated_at).toEqual(before.updated_at);
    });

    it('n8n phát được link rồi mới lỗi thư: coi là đã duyệt, trả link để quản lý tự gửi', async () => {
      const id = await pending();
      n8n.resume.mockImplementation(async () => {
        await contracts.issueToken(id);
        throw httpError(500);
      });
      expect(await contracts.approve(id, manager)).toMatchObject({ ok: true, emailSent: false, signUrl: expect.stringContaining('/ky/') });
      expect(await contractRow()).toMatchObject({ status: 'SENT', approved_by: 'Trần Quản Lý' });
    });
  });

  describe('4. quản lý rút hợp đồng đã gửi', () => {
    it('hợp đồng REJECTED, trả khách và căn, link ký hết dùng, báo khách và sale', async () => {
      const { id, token } = await sent();
      n8n.resume.mockClear();
      expect(await contracts.reject(id, 'Chủ nhà đổi ý', manager)).toMatchObject({ ok: true, emailSent: true });
      await expectReleased('REJECTED');
      expect(n8n.resume).not.toHaveBeenCalled();
      await expect(contracts.sign(token, { signerName: 'Lan', signature, agree: true }, '')).rejects.toMatchObject({ status: 400 });
      expect(await contracts.getPublic(token)).toMatchObject({ status: 'REJECTED' });
      expect(n8n.notifyCustomer).toHaveBeenCalledTimes(1);
      expect(n8n.notifyStaff).toHaveBeenCalledWith(expect.objectContaining({ assigneeId: 1 }));
      expect(await contracts.getL3State(id)).toMatchObject({ isClosed: true, shouldExpire: false, canRemind: false });
    });

    it('khách ký đúng lúc quản lý rút: chỉ một bên thắng, dữ liệu khớp nhau', async () => {
      const { id, token } = await sent();
      const results = await Promise.allSettled([
        contracts.sign(token, { signerName: 'Lan', signature, agree: true }, ''),
        contracts.reject(id, 'Rút', manager),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const status = (await contractRow()).status;
      if (status === 'SIGNED') {
        expect((await leadRow()).status).toBe('SIGNED');
        expect((await propertyRow()).status).toBe('RESERVED');
      } else await expectReleased('REJECTED');
    });
  });

  describe('5. huỷ sau ký', () => {
    const cancel = (id: number, body: object) => contracts.cancelSigned(id, { reason: 'Khách đổi ý', ...body }, manager);

    it('chưa nhận cọc: chỉ nhận NOT_RECEIVED', async () => {
      const { id } = await signed();
      for (const settlement of ['FORFEITED', 'REFUNDED', 'COMPENSATED']) {
        await expect(cancel(id, { settlement, refundAmount: settlement === 'REFUNDED' ? 1 : undefined })).rejects.toMatchObject({ status: 400 });
      }
      await cancel(id, { settlement: 'NOT_RECEIVED' });
      await expectReleased('CANCELLED');
      expect(await contractRow()).toMatchObject({ settlement: 'NOT_RECEIVED', refund_amount: null, cancelled_by: 'Trần Quản Lý', cancel_reason: 'Khách đổi ý' });
      expect(await events()).toEqual(expect.arrayContaining(['CONTRACT_CANCELLED', 'PROPERTY_REOPENED']));
    });

    it.each([
      [{ settlement: 'FORFEITED' }, '0'],
      [{ settlement: 'REFUNDED', refundAmount: 60_000_000 }, '60000000'],
      [{ settlement: 'COMPENSATED' }, '200000000'],
    ])('đã nhận cọc: %j trả lại %s', async (body, refund) => {
      const { id, token } = await signed(true);
      await expect(cancel(id, { settlement: 'NOT_RECEIVED' })).rejects.toMatchObject({ status: 400 });
      const before = await contractRow();
      await cancel(id, body);
      await expectReleased('CANCELLED');
      const after = await contractRow();
      expect(after).toMatchObject({ settlement: body.settlement, refund_amount: refund, signature: before.signature, sign_token: before.sign_token, signed_file_sha256: before.signed_file_sha256 });
      expect(after.cancelled_at).toBeInstanceOf(Date);
      expect(await contracts.getPublic(token)).toMatchObject({ status: 'CANCELLED', signature });
    });

    it('số tiền hoàn sai: 400 và không đổi gì', async () => {
      const { id } = await signed(true);
      for (const refundAmount of [undefined, 0, 100_000_001]) {
        await expect(cancel(id, { settlement: 'REFUNDED', refundAmount })).rejects.toMatchObject({ status: 400 });
      }
      await expect(cancel(id, { settlement: 'COMPENSATED', refundAmount: 1 })).rejects.toMatchObject({ status: 400 });
      expect((await contractRow()).status).toBe('SIGNED');
    });

    it('căn đã bán cũng huỷ được; sau đó lưu lại PDF được và lập hợp đồng mới cho cùng khách, cùng căn', async () => {
      const { id } = await signed(true);
      await properties.update(1, { status: 'SOLD' }, manager);
      await cancel(id, { settlement: 'FORFEITED' });
      await expectReleased('CANCELLED');
      await expect(contracts.archiveSigned(id, 'restore', manager)).resolves.toMatchObject({ ok: true });
      await expect(contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId: 1 }, sale)).resolves.toMatchObject({ status: 'DRAFTING' });
    });

    it('chỉ huỷ được hợp đồng đã ký, và chỉ một lần', async () => {
      const { id } = await sent();
      await expect(cancel(id, { settlement: 'NOT_RECEIVED' })).rejects.toMatchObject({ status: 409 });
      await set(`status = 'SIGNED', signed_at = now()`);
      const results = await Promise.allSettled([cancel(id, { settlement: 'NOT_RECEIVED' }), cancel(id, { settlement: 'NOT_RECEIVED' })]);
      expect(outcome(results)).toEqual([409, 'ok']);
    });
  });

  describe('6. căn đã bán', () => {
    beforeEach(async () => {
      // Khách 2: đang chờ duyệt lịch căn 1. Khách 3: đã xem căn 2, đã chốt lịch căn 1, không có email.
      // Khách 4: còn một lịch chờ khác ở căn 2. Khách 5: đã đóng, còn sót buổi NEW.
      await db.query(`INSERT INTO leads (name, phone, email, status, assigned_user_id, approval_url, lost_reason) VALUES
        ('Hai', '0900000002', 'hai@example.test', 'NEW', 1, 'http://n8n/x', NULL),
        ('Ba', '0900000003', NULL, 'CONFIRMED', 3, NULL, NULL),
        ('Tư', '0900000004', 'tu@example.test', 'CONFIRMED', 1, NULL, NULL),
        ('Năm', '0900000005', 'nam@example.test', 'LOST', 1, NULL, 'OTHER')`);
      await db.query(`INSERT INTO viewings (lead_id, property_id, viewing_time, status) VALUES
        (2, 1, now() + interval '1 day', 'NEW'), (3, 2, now() - interval '3 days', 'ATTENDED'), (3, 1, now() + interval '2 days', 'NEW'),
        (4, 1, now() + interval '3 days', 'NEW'), (4, 2, now() + interval '4 days', 'NEW'), (5, 1, now() + interval '5 days', 'NEW')`);
      await db.query(`INSERT INTO viewing_reschedule_tasks (viewing_id, lead_id, requested_viewing_time, due_at, last_requested_at)
        VALUES (3, 2, now(), now(), now())`);
    });

    it('chưa xác nhận nhận cọc thì chưa bán được, không huỷ lịch của ai', async () => {
      await signed();
      await expect(properties.update(1, { status: 'SOLD' }, manager)).rejects.toMatchObject({ status: 400 });
      expect((await propertyRow()).status).toBe('RESERVED');
      expect(await db.query(`SELECT 1 FROM viewings WHERE status = 'CANCELLED'`)).toHaveLength(0);
    });

    it('bán xong: huỷ lịch chờ của khách khác, đưa khách về đúng trạng thái, báo khách và sale', async () => {
      await signed(true);
      n8n.notifyStaff.mockClear();
      n8n.notifyCustomer.mockClear();
      n8n.notifyCustomer.mockImplementation(async (m: any) => m.to !== 'tu@example.test');
      const saved = await properties.update(1, { status: 'SOLD' }, manager);
      expect(saved).toMatchObject({ status: 'SOLD', cancelledViewings: 3 });
      expect(await db.query(`SELECT lead_id, property_id, status FROM viewings WHERE lead_id > 1 ORDER BY id`)).toEqual([
        { lead_id: 2, property_id: 1, status: 'CANCELLED' },
        { lead_id: 3, property_id: 2, status: 'ATTENDED' },
        { lead_id: 3, property_id: 1, status: 'CANCELLED' },
        { lead_id: 4, property_id: 1, status: 'CANCELLED' },
        { lead_id: 4, property_id: 2, status: 'NEW' },
        { lead_id: 5, property_id: 1, status: 'CANCELLED' },
      ]);
      expect(await leadRow(2)).toMatchObject({ status: 'CONSULTING', approval_url: null });
      expect(await leadRow(3)).toMatchObject({ status: 'VIEWED' });
      expect(await leadRow(4)).toMatchObject({ status: 'CONFIRMED' });
      expect(await leadRow(5)).toMatchObject({ status: 'LOST', lost_reason: 'OTHER' });
      expect(await events(2)).toContain('VIEWING_CANCELLED');
      expect(await events(1)).toContain('PROPERTY_SOLD');
      expect((await db.query('SELECT status FROM viewing_reschedule_tasks'))[0].status).toBe('CANCELLED');
      expect(n8n.notifyCustomer.mock.calls.map((c) => c[0].to).sort()).toEqual(['hai@example.test', 'tu@example.test']);
      const staff = n8n.notifyStaff.mock.calls.map((c) => c[0]);
      expect(staff.map((s: any) => [s.leadId, s.assigneeId]).sort()).toEqual([[2, 1], [3, 3], [4, 1]]);
      const byLead = new Map(staff.map((s: any) => [s.leadId, JSON.stringify(s)]));
      expect(byLead.get(2)).not.toContain('gọi');
      expect(byLead.get(3)).toContain('0900000003');
      expect(byLead.get(4)).toContain('0900000004');
    });

    it('danh sách admin cho biết số lịch đang chờ và lý do chưa bán được; ẩn căn không huỷ lịch', async () => {
      await signed();
      let [a, b] = await properties.findAllAdmin();
      expect(a).toMatchObject({ id: 1, openViewings: 3, sellBlockedReason: expect.stringContaining('tiền cọc') });
      expect(b).toMatchObject({ id: 2, openViewings: 1 });
      await contracts.markDepositReceived(1, manager);
      [a, b] = await properties.findAllAdmin();
      expect(a.sellBlockedReason).toBeNull();
      expect(await properties.update(2, { status: 'HIDDEN' }, manager)).toMatchObject({ status: 'HIDDEN', openViewings: 1 });
      expect(await db.query(`SELECT 1 FROM viewings WHERE property_id = 2 AND status = 'NEW'`)).toHaveLength(1);
    });
  });

  describe('7. căn ẩn', () => {
    it('công khai: ẩn thì 404, đã bán vẫn xem được; nội bộ vẫn đọc được căn ẩn', async () => {
      await db.query(`UPDATE properties SET status = CASE id WHEN 1 THEN 'HIDDEN' ELSE 'SOLD' END`);
      await expect(properties.findOnePublic(1)).rejects.toMatchObject({ status: 404 });
      expect(await properties.findOnePublic(2)).toMatchObject({ status: 'SOLD' });
      expect(await properties.findOne(1)).toMatchObject({ status: 'HIDDEN' });
    });
  });

  describe('8. chạy song song', () => {
    it('một khách, hai căn, bấm cùng lúc: một hợp đồng, bên kia 409, căn kia vẫn mở bán', async () => {
      const results = await Promise.allSettled([1, 2].map((propertyId) => contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId }, sale)));
      expect(outcome(results)).toEqual([409, 'ok']);
      expect(await db.query('SELECT 1 FROM contracts')).toHaveLength(1);
      expect((await Promise.all([propertyRow(1), propertyRow(2)])).map((p) => p.status).sort()).toEqual(['AVAILABLE', 'RESERVED']);
      expect((await leadRow()).status).toBe('DEPOSIT');
      expect((await contractRow()).hold_until.getTime() - Date.now()).toBeGreaterThan(29.9 * DAY);
    });

    it('chỉ mục duy nhất theo khách vẫn báo 409 dễ hiểu khi dữ liệu lệch', async () => {
      const c = await contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId: 1 }, sale);
      await db.query(`UPDATE leads SET status = 'VIEWED'`);
      await expect(contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId: 2 }, sale)).rejects.toMatchObject({
        status: 409, message: 'Khách này đã có hợp đồng đang xử lý',
      });
      expect(c.id).toBe(1);
    });

    it('ký hai lần cùng lúc: một lần được, chữ ký và sự kiện không bị ghi đè', async () => {
      const { token } = await sent();
      const results = await Promise.allSettled(['Một', 'Hai'].map((signerName) => contracts.sign(token, { signerName, signature, agree: true }, '')));
      expect(outcome(results)).toEqual([409, 'ok']);
      const winner = results[0].status === 'fulfilled' ? 'Một' : 'Hai';
      expect((await contractRow()).signer_name).toBe(winner);
      expect((await events()).filter((t) => t === 'CONTRACT_SIGNED')).toHaveLength(1);
    });

    it('ký đúng lúc đánh dấu hết hạn: trạng thái hợp đồng, khách và căn luôn khớp nhau', async () => {
      const { id, token } = await sent();
      // Vừa sát hạn: việc nào khoá trước thì việc đó thắng
      await set(`expires_at = now() + interval '60 milliseconds'`);
      await new Promise((r) => setTimeout(r, 50));
      const results = await Promise.allSettled([
        contracts.sign(token, { signerName: 'Lan', signature, agree: true }, ''),
        new Promise((r) => setTimeout(r, 12)).then(() => contracts.markExpired(id)),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(1);
      const status = (await contractRow()).status;
      if (status === 'EXPIRED') await expectReleased('EXPIRED');
      else {
        expect((await leadRow()).status).toBe(status === 'SIGNED' ? 'SIGNED' : 'DEPOSIT');
        expect((await propertyRow()).status).toBe('RESERVED');
      }
    });

    it('huỷ đúng lúc n8n lưu bản nháp: không lẫn trạng thái', async () => {
      const c = await contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId: 1 }, sale);
      await Promise.allSettled([contracts.cancelDraft(c.id, sale), contracts.saveDraft(c.id, draft(1))]);
      const status = (await contractRow()).status;
      expect(['REJECTED', 'PENDING_APPROVAL']).toContain(status);
      if (status === 'REJECTED') await expectReleased('REJECTED');
      else expect((await propertyRow()).status).toBe('RESERVED');
    });

    it('xác nhận nhận cọc hai lần cùng lúc: một lần 409, một sự kiện', async () => {
      const { id } = await signed();
      const results = await Promise.allSettled([contracts.markDepositReceived(id, manager), contracts.markDepositReceived(id, manager)]);
      expect(outcome(results)).toEqual([409, 'ok']);
      expect((await events()).filter((t) => t === 'DEPOSIT_RECEIVED')).toHaveLength(1);
    });
  });

  describe('13. sửa căn', () => {
    it('chỉ ghi cột được gửi: sửa mô tả lúc hợp đồng vừa giữ căn không trả RESERVED về AVAILABLE', async () => {
      const editing = properties.update(1, { description: 'Mới', price: 3_100_000_000 }, manager);
      const creating = contracts.create({ leadId: 1, depositAmount: 100_000_000, propertyId: 1 }, sale);
      await Promise.all([editing, creating]);
      expect(await propertyRow()).toMatchObject({ status: 'RESERVED', description: 'Mới', name: 'Nhà A' });
    });

    it('căn vừa thành RESERVED sau khi đọc: chỉ ghi cột được gửi nên trạng thái mới còn nguyên', async () => {
      const real = EntityManager.prototype.findOne;
      let reads = 0;
      const spy = jest.spyOn(EntityManager.prototype, 'findOne').mockImplementation(async function (this: EntityManager, ...args: any[]) {
        const row = await (real as any).apply(this, args);
        if (args[0] === Property && ++reads === 1) await db.query(`UPDATE properties SET status = 'RESERVED' WHERE id = 1`);
        return row;
      } as any);
      try {
        await properties.update(1, { description: 'Mới' }, manager);
        expect(reads).toBeGreaterThan(0);
      } finally {
        spy.mockRestore();
      }
      expect(await propertyRow()).toMatchObject({ status: 'RESERVED', description: 'Mới' });
    });

    it('hợp đồng chờ duyệt, đã gửi hoặc đã ký: không đổi được tên, địa chỉ, diện tích; sửa phần khác vẫn được', async () => {
      const id = await pending();
      for (const status of ['PENDING_APPROVAL', 'SENT', 'SIGNED']) {
        await set(`status = '${status}'`, id);
        for (const body of [{ name: 'Nhà C' }, { address: '9 Lê Lợi' }, { area: 81 }]) {
          await expect(properties.update(1, body, manager)).rejects.toMatchObject({ status: 409 });
        }
        // Form luôn gửi đủ tên, địa chỉ, diện tích: giá trị không đổi thì không bị chặn
        await expect(properties.update(1, { name: 'Nhà A', address: '1 Lê Lợi', area: 80, description: status }, manager)).resolves.toMatchObject({ description: status });
      }
      await contracts.cancelSigned(id, { settlement: 'NOT_RECEIVED', reason: 'x' }, manager);
      await expect(properties.update(1, { name: 'Nhà C' }, manager)).resolves.toMatchObject({ name: 'Nhà C' });
    });
  });
});
