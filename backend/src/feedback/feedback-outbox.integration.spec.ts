import { DataSource } from 'typeorm';
import { FeedbackOutboxEvent } from './feedback-outbox.entity';
import { FeedbackOutboxService } from './feedback-outbox.service';
import { DeliveryAction } from '../delivery/delivery-action.entity';

const url = process.env.FE33_TEST_DATABASE_URL;
(url ? describe : describe.skip)('L5 outbox: n8n tắt lâu không làm mất phản hồi (PostgreSQL)', () => {
  let db: DataSource;
  let outbox: FeedbackOutboxService;
  const n8n = { callWebhook: jest.fn() };
  const row = () => db.getRepository(FeedbackOutboxEvent).findOneByOrFail({ feedbackId: 7 });

  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '55433' || target.pathname !== '/fe33_test')
      throw new Error('Chỉ dùng DB tạm localhost:55433/fe33_test');
    db = new DataSource({ type: 'postgres', url, synchronize: true, entities: [FeedbackOutboxEvent, DeliveryAction] });
    await db.initialize();
    outbox = new FeedbackOutboxService(db, n8n as any);
  });
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
  });
  beforeEach(async () => {
    n8n.callWebhook.mockReset();
    await db.query('TRUNCATE feedback_outbox_events,delivery_actions RESTART IDENTITY');
    await db.getRepository(FeedbackOutboxEvent).save({
      eventId: 'feedback-submitted:7', feedbackId: 7, leadId: 1,
      payload: { eventId: 'feedback-submitted:7', feedbackId: 7, leadId: 1 }, nextAttemptAt: new Date(),
    });
  });
  const action = (status: 'STARTED' | 'COMPLETED') =>
    db.getRepository(DeliveryAction).save({ actionKey: 'L5_THANK_YOU:7', workflow: 'L5', actionType: 'THANK_YOU',
      entityType: 'FEEDBACK', entityId: 7, channel: 'EMAIL', status, attemptedAt: new Date() });

  it('giữ PENDING qua hàng chục lần lỗi, giãn tối đa 30 phút, rồi phát được khi n8n sống lại', async () => {
    n8n.callWebhook.mockRejectedValue(new Error('ECONNREFUSED'));
    let now = new Date();
    for (let i = 0; i < 12; i++) {
      now = new Date(Math.max(+now, +(await row()).nextAttemptAt) + 1);
      expect(await outbox.processDue(now)).toMatchObject({ failed: 1, review: 0 });
      const wait = +(await row()).nextAttemptAt - +now;
      expect(wait).toBeLessThanOrEqual(30 * 60_000);
    }
    expect(await row()).toMatchObject({ status: 'PENDING', attempts: 12 });
    n8n.callWebhook.mockResolvedValue(undefined);
    expect(await outbox.processDue(new Date(+now + 31 * 60_000))).toMatchObject({ dispatched: 1 });
  });

  it('chỉ chuyển REVIEW khi có thư chưa rõ đã gửi hay chưa', async () => {
    await db.getRepository(FeedbackOutboxEvent).update({ feedbackId: 7 }, { attempts: 4, acknowledgedAt: new Date() });
    n8n.callWebhook.mockRejectedValue(new Error('timeout'));
    await action('COMPLETED');
    expect(await outbox.processDue()).toMatchObject({ failed: 1, review: 0 });
    await db.query("UPDATE delivery_actions SET status='STARTED'");
    expect(await outbox.processDue(new Date(Date.now() + 31 * 60_000))).toMatchObject({ review: 1 });
    // Có hành động gửi chưa rõ kết quả: không tự phát lại
    expect(await outbox.processDue(new Date(Date.now() + 24 * 3_600_000))).toMatchObject({ processed: 0 });
    expect((await row()).status).toBe('REVIEW');
  });

  it('tự phục hồi sự kiện REVIEW cũ chưa từng tới n8n', async () => {
    await db.getRepository(FeedbackOutboxEvent).update({ feedbackId: 7 }, { status: 'REVIEW', attempts: 5, lastError: 'ECONNREFUSED' });
    n8n.callWebhook.mockResolvedValue(undefined);
    expect(await outbox.processDue()).toMatchObject({ dispatched: 1 });
    expect((await row()).status).toBe('DISPATCHED');
  });
});
