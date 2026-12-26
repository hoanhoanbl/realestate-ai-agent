import { DataSource } from 'typeorm';
import { of } from 'rxjs';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { User } from '../users/entities/user.entity';
import { Property } from '../properties/entities/property.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { ViewingRescheduleTask } from '../viewings/entities/viewing-reschedule-task.entity';
import { Contract } from '../contracts/entities/contract.entity';
import { Feedback } from '../feedback/entities/feedback.entity';
import { FeedbackWork, FeedbackWorkAlert, FeedbackWorkHistory } from '../feedback/feedback-work.entity';
import { FeedbackOutboxEvent } from '../feedback/feedback-outbox.entity';
import { DeliveryAction } from './delivery-action.entity';
import { DeliveryActionsService } from './delivery-actions.service';
import { LeadsService } from '../leads/leads.service';
import { LeadIntakeService } from '../leads/lead-intake.service';
import { ViewingsService } from '../viewings/viewings.service';
import { ContractsService } from '../contracts/contracts.service';
import { FeedbackWorkService } from '../feedback/feedback-work.service';
import { FeedbackOutboxService } from '../feedback/feedback-outbox.service';
import { FeedbackService } from '../feedback/feedback.service';

const url = process.env.FE33_TEST_DATABASE_URL;
const HOUR = 3_600_000;

(url ? describe : describe.skip)('harden-core-n8n-workflows Groups 3 & 5: Delivery recovery & L5 outbox (real PostgreSQL)', () => {
  let db: DataSource;
  let delivery: DeliveryActionsService;
  let leads: LeadsService;
  let viewings: ViewingsService;
  let contracts: ContractsService;
  let feedbackWork: FeedbackWorkService;
  let outbox: FeedbackOutboxService;
  let feedbackService: FeedbackService;
  let manager: User;
  let sale: User;
  let property: Property;

  const n8n = { callWebhook: jest.fn().mockResolvedValue(undefined), resume: jest.fn().mockResolvedValue(undefined) };

  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '55433' || target.pathname !== '/fe33_test') {
      throw new Error('Chỉ dùng PostgreSQL disposable localhost:55433/fe33_test');
    }
    db = new DataSource({
      type: 'postgres',
      url,
      synchronize: true,
      entities: [
        Lead,
        LeadEvent,
        User,
        Property,
        Viewing,
        ViewingRescheduleTask,
        Contract,
        Feedback,
        FeedbackWork,
        FeedbackWorkAlert,
        FeedbackWorkHistory,
        FeedbackOutboxEvent,
        DeliveryAction,
      ],
    });
    await db.initialize();
    delivery = new DeliveryActionsService(db);
    leads = new LeadsService(
      db.getRepository(Lead),
      db.getRepository(LeadEvent),
      db.getRepository(Viewing),
      db.getRepository(Property),
      n8n as any,
    );
    const intake = new LeadIntakeService(db.getRepository(Lead));
    viewings = new ViewingsService(
      db.getRepository(Viewing),
      db.getRepository(Lead),
      db.getRepository(Property),
      { post: () => of({}) } as any,
      leads,
      n8n as any,
      intake,
      delivery,
    );
    contracts = new ContractsService(
      db.getRepository(Contract),
      db.getRepository(Lead),
      db.getRepository(Viewing),
      db.getRepository(Property),
      leads,
      n8n as any,
    );
    feedbackWork = new FeedbackWorkService(db, n8n as any, leads);
    outbox = new FeedbackOutboxService(db, n8n as any, delivery);
    feedbackService = new FeedbackService(
      db.getRepository(Feedback),
      db.getRepository(Viewing),
      db.getRepository(Property),
      leads,
      n8n as any,
      feedbackWork,
      outbox,
    );
  });

  afterAll(async () => {
    outbox?.onModuleDestroy();
    if (db?.isInitialized) await db.destroy();
  });

  beforeEach(async () => {
    n8n.callWebhook.mockReset().mockResolvedValue(undefined);
    n8n.resume.mockReset().mockResolvedValue(undefined);
    await db.query(
      'TRUNCATE delivery_actions,feedback_outbox_events,feedback_work_alerts,feedback_work_history,feedback_work,contracts,feedbacks,viewing_reschedule_tasks,viewings,lead_events,leads,users,properties RESTART IDENTITY CASCADE',
    );
    manager = await db.getRepository(User).save({
      name: 'Quản lý',
      email: 'mgr@example.test',
      role: 'MANAGER',
      passwordHash: 'test',
      acceptingLeads: true,
    });
    sale = await db.getRepository(User).save({
      name: 'Sale 1',
      email: 'sale1@example.test',
      role: 'SALE',
      passwordHash: 'test',
      acceptingLeads: true,
    });
    property = await db.getRepository(Property).save({
      name: 'Căn hộ Sông Hàn',
      address: 'Đà Nẵng',
      price: 3_500_000_000,
      area: 75,
      type: 'APARTMENT',
      status: 'AVAILABLE',
    });
  });

  // ---- Task 3.1: DeliveryAction evidence & reconciliation ----
  it('3.1: distinguishes pre-send retry, ambiguous AFTER_SEND REVIEW, and operator reconciliation', async () => {
    const first = await delivery.begin({
      actionKey: 'L1B_APPROVED:10:2026-12-22T02:00:00.000Z',
      workflow: 'L1B',
      actionType: 'APPROVED',
      entityType: 'VIEWING',
      entityId: 10,
      executionId: 'exec-1',
      channel: 'EMAIL',
      recipientMasked: 'kh***@example.test',
    });
    expect(first.proceed).toBe(true);

    // Clear pre-send failure -> safe automatic retry
    await delivery.markFailed(first.actionId, { phase: 'BEFORE_SEND', reason: 'Template missing' });
    const retry = await delivery.begin({
      actionKey: 'L1B_APPROVED:10:2026-12-22T02:00:00.000Z',
      workflow: 'L1B',
      actionType: 'APPROVED',
      entityType: 'VIEWING',
      entityId: 10,
      executionId: 'exec-2',
      channel: 'EMAIL',
    });
    expect(retry.proceed).toBe(true);

    // Lost response AFTER_SEND -> REVIEW, never auto-resend!
    await delivery.markFailed(retry.actionId, { phase: 'AFTER_SEND', reason: 'SMTP connection reset' });
    const blocked = await delivery.begin({
      actionKey: 'L1B_APPROVED:10:2026-12-22T02:00:00.000Z',
      workflow: 'L1B',
      actionType: 'APPROVED',
      entityType: 'VIEWING',
      entityId: 10,
      executionId: 'exec-3',
      channel: 'EMAIL',
    });
    expect(blocked).toMatchObject({ proceed: false, needsFinalize: false, state: 'REVIEW' });
    expect(await delivery.listReview()).toHaveLength(1);

    // Operator verifies provider received it -> DELIVERED -> next begin returns needsFinalize=true (no resend!)
    await delivery.resolve(
      retry.actionId,
      { resolution: 'delivered', note: 'Kiểm tra Mailpit đã thấy thư', receipt: '<msg-99@mailpit>' },
      { id: manager.id, email: manager.email, name: manager.name, role: 'MANAGER' },
    );
    const resumeFinalize = await delivery.begin({
      actionKey: 'L1B_APPROVED:10:2026-12-22T02:00:00.000Z',
      workflow: 'L1B',
      actionType: 'APPROVED',
      entityType: 'VIEWING',
      entityId: 10,
      executionId: 'exec-4',
      channel: 'EMAIL',
    });
    expect(resumeFinalize).toMatchObject({
      proceed: false,
      needsFinalize: true,
      state: 'DELIVERED',
      receipt: '<msg-99@mailpit>',
    });
  });

  // ---- Task 3.2: L1b recovery, compensation, reschedule version, old link click ----
  it('3.2: approval commits CONFIRMED/APPROVED first, L1b records VIEWING_CONFIRMATION_SENT once without duplicate SMTP, handles reschedule & old viewing click', async () => {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách L1b',
      phone: '0902000001',
      email: 'l1b@example.test',
      status: 'NEW',
      automationStatus: 'COMPLETED',
      assignedUserId: sale.id,
      assignedAt: new Date(),
    });
    const t1 = new Date(Date.now() + 24 * HOUR);
    const v1 = await db.getRepository(Viewing).save({
      leadId: lead.id,
      propertyId: property.id,
      viewingTime: t1,
      status: 'NEW',
      manageToken: 'tok-l1b-1',
    });

    // Lịch chưa duyệt thì không gửi thư chốt; duyệt chốt lịch trước, thư gửi sau
    expect((await viewings.l1bPrepare(v1.id, { event: 'approved', by: 'Sale 1' })).action).toBe('SKIP');
    await leads.approve(lead.id, { id: sale.id, email: sale.email, name: sale.name, role: 'SALE' });
    expect((await db.getRepository(Lead).findOneByOrFail({ id: lead.id })).status).toBe('CONFIRMED');

    let smtpCount = 0;
    const prep1 = await viewings.l1bPrepare(v1.id, { event: 'approved', by: 'Sale 1', executionId: 'run-1' });
    expect(prep1.action).toBe('SEND');
    smtpCount++; // Simulated SMTP accepted!

    // Simulate crash right after SMTP accepted (only markDelivered succeeded, DB updates did not run yet!)
    await delivery.markDelivered(prep1.actionId!, { receipt: '<l1b-1@smtp.test>' });
    expect(await db.getRepository(LeadEvent).countBy({ leadId: lead.id, type: 'VIEWING_CONFIRMATION_SENT' })).toBe(0);

    // Recovery run -> MUST return FINALIZE_ONLY (NO second SMTP send!)
    const prepRetry = await viewings.l1bPrepare(v1.id, { event: 'approved', by: 'Sale 1', executionId: 'run-2' });
    expect(prepRetry.action).toBe('FINALIZE_ONLY');
    expect(smtpCount).toBe(1);

    const finalized = await viewings.l1bFinalize(v1.id, {
      actionId: prepRetry.actionId!,
      event: 'approved',
      viewingTime: t1.toISOString(),
      by: 'Sale 1',
      receipt: prepRetry.receipt ?? undefined,
    });
    expect(finalized).toMatchObject({
      ok: true,
      status: 'COMPLETED',
      confirmationSentEvent: true,
    });

    // Running L1b again for same version -> SKIP!
    const prepAgain = await viewings.l1bPrepare(v1.id, { event: 'approved', by: 'Sale 1', executionId: 'run-3' });
    expect(prepAgain.action).toBe('SKIP');
    expect(smtpCount).toBe(1);
    expect((await db.getRepository(Lead).findOneByOrFail({ id: lead.id })).status).toBe('CONFIRMED');
    expect(await db.getRepository(LeadEvent).countBy({ leadId: lead.id, type: 'APPROVED' })).toBe(1);
    expect(await db.getRepository(LeadEvent).countBy({ leadId: lead.id, type: 'VIEWING_CONFIRMATION_SENT' })).toBe(1);

    // Reschedule to t2 -> new version sends once
    const t2 = new Date(Date.now() + 48 * HOUR);
    await db.getRepository(Viewing).update(v1.id, { viewingTime: t2 });
    const prepResched = await viewings.l1bPrepare(v1.id, { event: 'rescheduled', by: 'Sale 1', executionId: 'run-4' });
    expect(prepResched.action).toBe('SEND');
    smtpCount++;
    await viewings.l1bFinalize(v1.id, {
      actionId: prepResched.actionId!,
      event: 'rescheduled',
      viewingTime: t2.toISOString(),
      by: 'Sale 1',
      receipt: '<l1b-2@smtp.test>',
    });
    expect(smtpCount).toBe(2);
    expect(await db.getRepository(LeadEvent).countBy({ leadId: lead.id, type: 'VIEWING_CONFIRMATION_SENT' })).toBe(2);

    // Clicking link of an older viewing after a newer viewing exists -> SKIP!
    await db.getRepository(Viewing).update(v1.id, { status: 'ATTENDED' });
    await db.getRepository(Viewing).save({
      leadId: lead.id,
      propertyId: property.id,
      viewingTime: new Date(Date.now() + 72 * HOUR),
      status: 'NEW',
      manageToken: 'tok-l1b-2',
    });
    const oldClick = await viewings.l1bPrepare(v1.id, { event: 'approved', by: 'Sale 1' });
    expect(oldClick.action).toBe('SKIP');
  });

  // ---- Task 3.3: L3 re-check before reminder or expiry & idempotent token reuse ----
  it('3.3: L3 detects signed contract on lost resume, blocks reminder on expired link, and reuses valid token on retry', async () => {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách L3',
      phone: '0902000002',
      email: 'l3@example.test',
      status: 'DEPOSIT',
      assignedUserId: sale.id,
    });
    const contract = await db.getRepository(Contract).save({
      leadId: lead.id,
      propertyId: property.id,
      depositAmount: 100_000_000,
      propertyPrice: 3_500_000_000,
      status: 'PENDING_APPROVAL',
      title: 'HĐ cọc',
      content: 'Nội dung',
    });

    // Issue sign token -> then retry after clear pre-send error -> MUST reuse same token!
    const issued1 = await contracts.issueToken(contract.id);
    const issued2 = await contracts.issueToken(contract.id);
    expect(issued1.reused).toBe(false);
    expect(issued2.reused).toBe(true);
    expect(issued2.token).toBe(issued1.token);

    // Valid active SENT contract -> canRemind=true
    const activeState = await contracts.getL3State(contract.id);
    expect(activeState).toMatchObject({ status: 'SENT', canRemind: true, linkExpired: false, isSigned: false });

    // Expired link while still SENT -> canRemind=false, shouldExpire=true
    await db.getRepository(Contract).update(contract.id, { expiresAt: new Date(Date.now() - 1000) });
    const expiredState = await contracts.getL3State(contract.id);
    expect(expiredState).toMatchObject({ status: 'SENT', canRemind: false, linkExpired: true, shouldExpire: true });

    // Restore expiry, customer signs while n8n resume fails -> L3 re-read sees isSigned=true and markExpired refuses!
    await db.getRepository(Contract).update(contract.id, { expiresAt: new Date(Date.now() + 24 * HOUR) });
    n8n.resume.mockRejectedValueOnce(new Error('n8n down'));
    await contracts.sign(issued1.token, { signerName: 'Khách L3', signature: 'data:image/png;base64,AAA' }, '127.0.0.1');
    const signedState = await contracts.getL3State(contract.id);
    expect(signedState).toMatchObject({ status: 'SIGNED', isSigned: true, canRemind: false, shouldExpire: false });
    await expect(contracts.markExpired(contract.id)).rejects.toMatchObject({ status: 409 });
  });

  // ---- Tasks 3.4, 5.1, 5.2: L5 transactional outbox + decoupled 3 actions ----
  it('5.1 & 5.2 & 3.4: saves feedback + work + outbox atomically, replays after n8n outage with same eventId, and isolates 1-star alert from AI/thank-you failure', async () => {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách L5',
      phone: '0902000003',
      email: 'l5@example.test',
      status: 'VIEWED',
      assignedUserId: sale.id,
    });
    const viewing = await db.getRepository(Viewing).save({
      leadId: lead.id,
      propertyId: property.id,
      viewingTime: new Date(Date.now() - 3 * HOUR),
      status: 'ATTENDED',
    });
    const { token } = await feedbackService.createLink(lead.id, viewing.id);

    // 5.1 Rollback test: force outbox insert to fail -> feedback & work must NOT be saved!
    await db.query("ALTER TABLE feedback_outbox_events ADD CONSTRAINT test_fail_outbox CHECK (feedback_id < 0)");
    try {
      await expect(feedbackService.submit(token, { rating: 1, interest: 'NONE', comment: 'Rất tệ' })).rejects.toBeDefined();
    } finally {
      await db.query('ALTER TABLE feedback_outbox_events DROP CONSTRAINT test_fail_outbox');
    }
    expect(await db.getRepository(FeedbackWork).count()).toBe(0);
    expect(await db.getRepository(FeedbackOutboxEvent).count()).toBe(0);
    expect((await db.getRepository(Feedback).findOneByOrFail({ token })).submittedAt).toBeNull();

    // 5.2 n8n is DOWN when customer submits 1-star feedback!
    n8n.callWebhook.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await feedbackService.submit(token, { rating: 1, interest: 'NONE', comment: 'Thái độ chưa tốt' });
    // Wait a tick for async dispatchOne rejection handling
    await new Promise((r) => setTimeout(r, 50));

    const works = await db.getRepository(FeedbackWork).find();
    const outboxes = await db.getRepository(FeedbackOutboxEvent).find();
    expect(works).toHaveLength(1);
    expect(outboxes).toHaveLength(1);
    const evId = outboxes[0].eventId;
    expect(outboxes[0].status).toBe('PENDING');
    expect(outboxes[0].attempts).toBe(1);

    // Backend restart / n8n comes back online -> poller replays with the EXACT SAME eventId!
    n8n.callWebhook.mockResolvedValueOnce(undefined);
    const replay = await outbox.processDue(new Date(Date.now() + 10 * 60_000));
    expect(replay.dispatched).toBe(1);
    expect(n8n.callWebhook).toHaveBeenLastCalledWith('feedback-submitted', {
      eventId: evId,
      feedbackId: works[0].feedbackId,
      leadId: lead.id,
    });

    // L5 acknowledges durably -> gets 3 independent action statuses
    const ack1 = await outbox.acknowledge(works[0].feedbackId, 'l5-exec-1');
    expect(ack1.needsManagerAlert).toBe(true);
    expect(ack1.needsThankYou).toBe(true);
    expect(ack1.acknowledgedAt).not.toBeNull();

    // Simulate: AI fails (BEFORE_SEND), Thank-You email hits SMTP timeout (AFTER_SEND -> REVIEW),
    // BUT Manager Alert STILL SUCCEEDS independently!
    const aiBegin = await delivery.begin({
      actionKey: `L5_ANALYZE:${works[0].feedbackId}`,
      workflow: 'L5', actionType: 'ANALYZE', entityType: 'FEEDBACK', entityId: works[0].feedbackId, leadId: lead.id, channel: 'AI',
    });
    await delivery.markFailed(aiBegin.actionId, { phase: 'BEFORE_SEND', reason: 'Gemini 503' });

    const beginAlert = () => delivery.begin({
      actionKey: `L5_MANAGER_ALERT:${works[0].feedbackId}`,
      workflow: 'L5', actionType: 'MANAGER_ALERT', entityType: 'FEEDBACK', entityId: works[0].feedbackId, leadId: lead.id, channel: 'EMAIL', recipientMasked: 'manager',
    });
    const starts = await Promise.all([beginAlert(), beginAlert()]);
    expect(starts.filter(result => result.proceed)).toHaveLength(1);
    expect(starts[0].actionId).toBe(starts[1].actionId);
    const alertBegin = starts.find(result => result.proceed)!;
    expect(alertBegin.proceed).toBe(true);
    await delivery.markCompleted(alertBegin.actionId, { receipt: '<alert-1@smtp.test>' });

    const thankBegin = await delivery.begin({
      actionKey: `L5_THANK_YOU:${works[0].feedbackId}`,
      workflow: 'L5', actionType: 'THANK_YOU', entityType: 'FEEDBACK', entityId: works[0].feedbackId, leadId: lead.id, channel: 'EMAIL', recipientMasked: 'l5***@example.test',
    });
    await delivery.markFailed(thankBegin.actionId, { phase: 'AFTER_SEND', reason: 'SMTP timeout on thank-you' });

    const fin1 = await outbox.finalize(works[0].feedbackId);
    expect(fin1.status).toBe('REVIEW');
    expect(fin1.actions).toEqual({
      analyze: 'FAILED_BEFORE_SEND',
      managerAlert: 'COMPLETED',
      thankYou: 'REVIEW',
    });

    // Duplicate delivery / replay: Manager alert MUST NOT fire a second time! Thank-you stays blocked in REVIEW! Only AI can retry!
    const alertAgain = await delivery.begin({
      actionKey: `L5_MANAGER_ALERT:${works[0].feedbackId}`,
      workflow: 'L5', actionType: 'MANAGER_ALERT', entityType: 'FEEDBACK', entityId: works[0].feedbackId, leadId: lead.id, channel: 'EMAIL',
    });
    expect(alertAgain).toMatchObject({ proceed: false, state: 'COMPLETED' });

    const thankAgain = await delivery.begin({
      actionKey: `L5_THANK_YOU:${works[0].feedbackId}`,
      workflow: 'L5', actionType: 'THANK_YOU', entityType: 'FEEDBACK', entityId: works[0].feedbackId, leadId: lead.id, channel: 'EMAIL',
    });
    expect(thankAgain).toMatchObject({ proceed: false, state: 'REVIEW' });

    const aiRetry = await delivery.begin({
      actionKey: `L5_ANALYZE:${works[0].feedbackId}`,
      workflow: 'L5', actionType: 'ANALYZE', entityType: 'FEEDBACK', entityId: works[0].feedbackId, leadId: lead.id, channel: 'AI',
    });
    expect(aiRetry.proceed).toBe(true);
    const result = { sentiment: 'NEGATIVE', summary: 'Cần hỗ trợ', nextAction: 'Gọi lại' };
    await Promise.all([1, 2].map(() => feedbackService.saveAiResult(works[0].feedbackId, result)));
    expect(await db.getRepository(LeadEvent).countBy({ leadId: lead.id, type: 'FEEDBACK_ANALYZED' })).toBe(1);
    await delivery.markCompleted(aiRetry.actionId);

    // Manager reconciles thank-you as delivered -> complete -> outbox becomes COMPLETED!
    await delivery.resolve(
      thankBegin.actionId,
      { resolution: 'delivered', note: 'Thư cảm ơn đã có trong Mailpit', receipt: '<thanks-1@smtp>' },
      { id: manager.id, email: manager.email, name: manager.name, role: 'MANAGER' },
    );
    expect(await db.getRepository(FeedbackOutboxEvent).findOneByOrFail({ feedbackId: works[0].feedbackId }))
      .toMatchObject({ status: 'PENDING' });
    expect(await db.getRepository(DeliveryAction).findOneByOrFail({ id: thankBegin.actionId }))
      .toMatchObject({ status: 'COMPLETED', receipt: '<thanks-1@smtp>' });
    const fin2 = await outbox.finalize(works[0].feedbackId);
    expect(fin2.status).toBe('COMPLETED');
  });
});
