import { DataSource } from 'typeorm';
import { of } from 'rxjs';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { User } from '../users/entities/user.entity';
import { Property } from '../properties/entities/property.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { ViewingRescheduleTask } from '../viewings/entities/viewing-reschedule-task.entity';
import { ChatLog } from '../chat-logs/chat-log.entity';
import { Contract } from '../contracts/entities/contract.entity';
import { Feedback } from '../feedback/entities/feedback.entity';
import { FeedbackWork } from '../feedback/feedback-work.entity';
import { FollowupTask } from './followup-task.entity';
import { FollowupsService } from './followups.service';
import { LadderService } from './ladder.service';
import { FOLLOWUP_SELECTOR_SQL, FOLLOWUP_SNAPSHOT_SQL } from './followup-sql';
import { isFollowupDue, type FollowupSnapshot } from './followup-policy';
import { LeadsService } from '../leads/leads.service';
import { LeadIntakeService } from '../leads/lead-intake.service';
import { ViewingsService } from '../viewings/viewings.service';
import { buildViewingConfirmationNote, hasValidCareEmailConsent } from '../leads/lead.constants';

const url = process.env.FE33_TEST_DATABASE_URL;
const HOUR = 3_600_000;
const DAY = 86_400_000;

(url ? describe : describe.skip)('harden-core-n8n-workflows Group 2: L9 & L2 validity (real PostgreSQL)', () => {
  let db: DataSource;
  let ladder: LadderService;
  let followups: FollowupsService;
  let leadsService: LeadsService;
  let intake: LeadIntakeService;
  let viewings: ViewingsService;
  let manager: User;
  let sale: User;
  let otherSale: User;
  let property: Property;

  const n8n = { callWebhook: jest.fn().mockResolvedValue(undefined), resume: jest.fn().mockResolvedValue(undefined), notifyStaff: jest.fn().mockResolvedValue(true), notifyCustomer: jest.fn().mockResolvedValue(true) };
  const prevLinkSecret = process.env.LADDER_LINK_SECRET;
  const prevWebhookSecret = process.env.WEBHOOK_SECRET;
  const ago = (days: number) => new Date(Date.now() - days * DAY);

  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '55433' || target.pathname !== '/fe33_test') {
      throw new Error('Chỉ dùng PostgreSQL disposable localhost:55433/fe33_test');
    }
    process.env.WEBHOOK_SECRET = 'harden-test-webhook-secret';
    process.env.LADDER_LINK_SECRET = 'harden-test-ladder-link-secret-' + 'a'.repeat(32);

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
        ChatLog,
        Contract,
        Feedback,
        FeedbackWork,
        FollowupTask,
      ],
    });
    await db.initialize();
    leadsService = new LeadsService(
      db.getRepository(Lead),
      db.getRepository(LeadEvent),
      db.getRepository(Viewing),
      db.getRepository(Property),
      n8n as any,
    );
    intake = new LeadIntakeService(db.getRepository(Lead));
    viewings = new ViewingsService(
      db.getRepository(Viewing),
      db.getRepository(Lead),
      db.getRepository(Property),
      { post: () => of({}) } as any,
      leadsService,
      n8n as any,
      intake,
    );
    ladder = new LadderService(db, n8n as any, leadsService);
    followups = new FollowupsService(db, leadsService, ladder);
  });

  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    if (prevLinkSecret === undefined) delete process.env.LADDER_LINK_SECRET;
    else process.env.LADDER_LINK_SECRET = prevLinkSecret;
    if (prevWebhookSecret === undefined) delete process.env.WEBHOOK_SECRET;
    else process.env.WEBHOOK_SECRET = prevWebhookSecret;
  });

  beforeEach(async () => {
    n8n.callWebhook.mockReset().mockResolvedValue(undefined);
    n8n.resume.mockReset().mockResolvedValue(undefined);
    await db.query(
      'TRUNCATE followup_tasks,feedback_work,contracts,feedbacks,viewing_reschedule_tasks,viewings,lead_events,leads,users,properties,chat_logs RESTART IDENTITY CASCADE',
    );
    manager = await db.getRepository(User).save({
      name: 'Quản lý',
      email: 'manager@example.test',
      role: 'MANAGER',
      passwordHash: 'test',
      acceptingLeads: true,
    });
    sale = await db.getRepository(User).save({
      name: 'Sale A',
      email: 'sale-a@example.test',
      role: 'SALE',
      passwordHash: 'test',
      acceptingLeads: true,
    });
    otherSale = await db.getRepository(User).save({
      name: 'Sale B',
      email: 'sale-b@example.test',
      role: 'SALE',
      passwordHash: 'test',
      acceptingLeads: true,
    });
    property = await db.getRepository(Property).save({
      name: 'Nhà Biển Mỹ Khê',
      address: 'Đà Nẵng',
      price: 4_000_000_000,
      area: 100,
      type: 'HOUSE',
      status: 'AVAILABLE',
    });
  });

  async function createLadderDraft(lead: Lead) {
    const due = (await ladder.due()).find((d: any) => d.leadId === lead.id);
    expect(due).toBeDefined();
    const claimed = await followups.claim({
      leadId: lead.id,
      type: `LADDER_${due.kind}` as any,
      viewingId: 0,
      viewingTime: new Date(due.anchor).toISOString(),
      owner: 'l9-test',
      ...(due.step ? { step: due.step } : {}),
    });
    expect(claimed.claimed).toBe(true);
    await followups.start(claimed.taskId!, claimed.token!);
    await ladder.suggestion(claimed.taskId!, {
      token: claimed.token!,
      suggestion: { action: 'SEND_EMAIL', reason: 'Gửi gợi ý chăm sóc', emailDraft: 'Chào anh/chị' },
    });
    const link = await ladder.link(claimed.taskId!);
    const linkToken = link.approveUrl.split('/').pop()!;
    await followups.actionDone(claimed.taskId!, { token: claimed.token! });
    await followups.complete(claimed.taskId!, claimed.token!);
    return { taskId: claimed.taskId!, linkToken, due };
  }

  // ---- Task 2.1: Dedicated L9 care email permission ----
  it('2.1: legacy consent_marketing=true does NOT grant L9 permission; internal task still runs, email blocked', async () => {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách cũ marketing',
      phone: '0901000001',
      email: 'legacy@example.test',
      status: 'CONSULTING',
      consentMarketing: true,
      // careEmailConsent defaults to false on upgrade
      assignedUserId: sale.id,
      assignedAt: ago(1.2),
      createdAt: ago(1.2),
    });
    expect(hasValidCareEmailConsent(lead)).toBe(false);
    const { linkToken } = await createLadderDraft(lead);
    const preview = await ladder.preview(linkToken);
    expect(preview).toMatchObject({ state: 'OPEN', refusal: 'NO_CONSENT', canSend: false });
    await expect(ladder.confirm(linkToken, { decision: 'SEND', text: 'Xin chào' })).rejects.toMatchObject({ status: 400 });
  });

  it('2.1: customer self-service grants and revokes care email consent; changing email invalidates permission', async () => {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách tự phục vụ',
      phone: '0901000002',
      email: 'self@example.test',
      status: 'CONFIRMED',
      assignedUserId: sale.id,
      assignedAt: ago(1),
      createdAt: ago(1),
    });
    const viewing = await db.getRepository(Viewing).save({
      leadId: lead.id,
      propertyId: property.id,
      viewingTime: new Date(Date.now() + 12 * HOUR),
      status: 'NEW',
      manageToken: 'tok-self-service-001',
    });

    const before = await viewings.getManageInfo(viewing.manageToken!);
    expect(before.careEmailConsent).toBe(false);
    expect(before.emailMasked).toBe('se***@example.test');

    const granted = await viewings.updateCustomerCareEmailConsent(viewing.manageToken!, true);
    expect(granted.careEmailConsent).toBe(true);
    let stored = await db.getRepository(Lead).findOneByOrFail({ id: lead.id });
    expect(stored.careEmailConsent).toBe(true);
    expect(stored.careEmailConsentEmail).toBe('self@example.test');
    expect(stored.careEmailConsentSource).toBe('manage_link');
    expect(stored.careEmailConsentVersion).toBe('care-email-v1');

    // Changing email invalidates existing L9 permission until re-confirmed
    await db.getRepository(Lead).update(lead.id, { email: 'changed@example.test' });
    const afterEmailChange = await viewings.getManageInfo(viewing.manageToken!);
    expect(afterEmailChange.careEmailConsent).toBe(false);

    // Re-confirm for new email, then revoke
    await viewings.updateCustomerCareEmailConsent(viewing.manageToken!, true);
    stored = await db.getRepository(Lead).findOneByOrFail({ id: lead.id });
    expect(hasValidCareEmailConsent(stored)).toBe(true);
    expect(stored.careEmailConsentEmail).toBe('changed@example.test');

    await viewings.updateCustomerCareEmailConsent(viewing.manageToken!, false);
    stored = await db.getRepository(Lead).findOneByOrFail({ id: lead.id });
    expect(hasValidCareEmailConsent(stored)).toBe(false);
    expect(stored.careEmailRevokedAt).not.toBeNull();
  });

  // ---- Task 2.2: Unified L9 REACH & QUIET validity (5 page-9 cases + edge cases) ----
  it('2.2: blocks stale REACH draft when contacted or confirmed, while plain NOTE_ADDED on REACH stays allowed', async () => {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách REACH',
      phone: '0901000003',
      email: 'reach@example.test',
      status: 'CONSULTING',
      careEmailConsent: true,
      careEmailConsentEmail: 'reach@example.test',
      careEmailConsentAt: ago(2),
      assignedUserId: sale.id,
      assignedAt: ago(1.2),
      createdAt: ago(1.2),
    });
    const { taskId, linkToken } = await createLadderDraft(lead);

    // Control case: plain internal note on REACH still allows preview & confirm & send
    await db.getRepository(LeadEvent).save({ leadId: lead.id, type: 'NOTE_ADDED', note: 'Ghi chú nội bộ' });
    expect(await ladder.preview(linkToken)).toMatchObject({ state: 'OPEN', canSend: true });

    // Case 1: contacted before confirm -> EXPIRED (ALREADY_CONTACTED)
    await db.getRepository(Lead).update(lead.id, { contactedAt: new Date() });
    expect(await ladder.preview(linkToken)).toMatchObject({ state: 'EXPIRED', invalidCode: 'ALREADY_CONTACTED', canSend: false });
    await expect(ladder.confirm(linkToken, { decision: 'SEND', text: 'Xin chào' })).rejects.toMatchObject({ status: 400 });

    // Revert contactedAt, then approve, then confirm a viewing before worker start -> blocked at start!
    await db.getRepository(Lead).update(lead.id, { contactedAt: null });
    await ladder.confirm(linkToken, { decision: 'SEND', text: 'Xin chào sau ghi chú' });
    const parent = await db.getRepository(FollowupTask).findOneByOrFail({ id: taskId });
    const emailClaim = await followups.claim({
      type: 'LADDER_EMAIL',
      ladderTaskId: taskId,
      leadId: lead.id,
      viewingId: 0,
      viewingTime: parent.viewingTime.toISOString(),
      owner: 'mail-worker',
    });
    expect(emailClaim.claimed).toBe(true);

    // Viewing confirmed after claim, before start -> start MUST block!
    await db.getRepository(Lead).update(lead.id, { status: 'CONFIRMED' });
    const startRes = await followups.start(emailClaim.taskId!, emailClaim.token!);
    expect(startRes).toMatchObject({ allowed: false, reasonCode: 'VIEWING_CONFIRMED' });
    expect(await db.getRepository(LeadEvent).countBy({ leadId: lead.id, type: 'LADDER_BLOCKED' })).toBeGreaterThanOrEqual(1);
  });

  it('2.2: QUIET draft excludes its own LADDER_APPROVED event, but blocks on new activity, open viewing, feedback, contract, or owner change', async () => {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách QUIET',
      phone: '0901000004',
      email: 'quiet@example.test',
      status: 'VIEWED',
      contactedAt: ago(7.9), // sau assignedAt: liên hệ phải nằm trong phiên phụ trách hiện tại
      careEmailConsent: true,
      careEmailConsentEmail: 'quiet@example.test',
      careEmailConsentAt: ago(8),
      assignedUserId: sale.id,
      assignedAt: ago(8),
      createdAt: ago(8),
    });
    const { taskId, linkToken } = await createLadderDraft(lead);

    // Approve QUIET draft -> creates LADDER_APPROVED event (which is in LEAD_ACTIVITY_EVENT_TYPES!)
    // Our self-exclusion MUST ensure claim & start STILL SUCCEED!
    await ladder.confirm(linkToken, { decision: 'SEND', text: 'Chăm sóc sau im lặng' });
    const parent = await db.getRepository(FollowupTask).findOneByOrFail({ id: taskId });
    const emailClaim = await followups.claim({
      type: 'LADDER_EMAIL',
      ladderTaskId: taskId,
      leadId: lead.id,
      viewingId: 0,
      viewingTime: parent.viewingTime.toISOString(),
      owner: 'quiet-mail-1',
    });
    expect(emailClaim.claimed).toBe(true);

    // Active contract created before start -> blocked!
    const contract = await db.getRepository(Contract).save({
      leadId: lead.id,
      propertyId: property.id,
      depositAmount: 100_000_000,
      propertyPrice: 4_000_000_000,
      status: 'DRAFTING',
    });
    expect(await followups.start(emailClaim.taskId!, emailClaim.token!)).toMatchObject({ allowed: false, reasonCode: 'LIVE_CONTRACT' });
    await db.getRepository(Contract).delete(contract.id);

    // New business activity (NOTE_ADDED) after quiet anchor -> blocked!
    const noteEv = await db.getRepository(LeadEvent).save({ leadId: lead.id, type: 'NOTE_ADDED', note: 'Khách vừa gọi lại' });
    expect(await followups.start(emailClaim.taskId!, emailClaim.token!)).toMatchObject({ allowed: false, reasonCode: 'NEW_ACTIVITY' });
    await db.getRepository(LeadEvent).delete(noteEv.id);

    // Reassign to another sale -> blocked!
    await db.getRepository(Lead).update(lead.id, { assignedUserId: otherSale.id });
    expect(await followups.start(emailClaim.taskId!, emailClaim.token!)).toMatchObject({ allowed: false, reasonCode: 'ASSIGNEE_CHANGED' });
    await db.getRepository(Lead).update(lead.id, { assignedUserId: sale.id });

    // Clean state (only its own LADDER_APPROVED event exists) -> start ALLOWED!
    expect(await followups.start(emailClaim.taskId!, emailClaim.token!)).toMatchObject({
      allowed: true,
      delivery: { email: 'quiet@example.test', text: 'Chăm sóc sau im lặng' },
    });
  });

  async function missedVisit() {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách FE-46', phone: '0901000046', email: 'l2@example.test',
      status: 'CONFIRMED', assignedUserId: sale.id, firstResponseAt: new Date(),
    });
    const viewingTime = new Date(Date.now() - 5 * HOUR);
    const visit = await db.getRepository(Viewing).save({
      leadId: lead.id, propertyId: property.id, viewingTime, status: 'NEW',
    });
    await viewings.recordAttendance(visit.id, { outcome: 'NO_SHOW', next: 'CLOSE' }, sale);
    const dto = { leadId: lead.id, viewingId: visit.id, viewingTime: viewingTime.toISOString(),
      type: 'REBOOK_INVITE' as const, owner: 'worker-1' };
    const due = async () => (await db.query(FOLLOWUP_SELECTOR_SQL)).filter(
      (r: any) => r.type === 'REBOOK_INVITE' && r.viewing_id === visit.id);
    return { dto, due };
  }

  it('FE-46: late attendance starts a new two-hour window, concurrent workers deliver only once', async () => {
    const { dto, due } = await missedVisit();
    const visit = await db.getRepository(Viewing).findOneByOrFail({ id: dto.viewingId });
    expect(visit.noShowAt).toBeInstanceOf(Date);
    expect(await due()).toHaveLength(1);
    await expect(viewings.recordAttendance(visit.id, { outcome: 'NO_SHOW', next: 'CLOSE' }, sale)).rejects.toThrow();
    const claims = await Promise.all([followups.claim(dto), followups.claim({ ...dto, owner: 'worker-2' })]);
    expect(claims.filter(c => c.claimed)).toHaveLength(1);
    const job = claims.find(c => c.claimed)!;
    expect(await followups.start(job.taskId!, job.token!)).toMatchObject({ allowed: true, email: 'l2@example.test' });
    await followups.actionDone(job.taskId!, { token: job.token!, receipt: 'mock-mail' });
    await db.getRepository(FollowupTask).update(job.taskId!, { leaseUntil: new Date(0) });
    expect(await due()).toHaveLength(1);
    await followups.complete(job.taskId!, job.token!);
    expect(await due()).toHaveLength(0);
    expect(await db.getRepository(LeadEvent).countBy({ leadId: dto.leadId, type: 'REBOOK_INVITE_SENT' })).toBe(1);
  });

  it('FE-46: a new booking after claim cancels the invitation and logs only once', async () => {
    const { dto, due } = await missedVisit();
    const job = await followups.claim(dto);
    await db.getRepository(Viewing).save({ propertyId: property.id, leadId: dto.leadId,
      viewingTime: new Date(Date.now() + 8 * HOUR), status: 'NEW' });
    expect(await followups.start(job.taskId!, job.token!)).toMatchObject({ allowed: false, skipped: true });
    expect(await due()).toHaveLength(0);
    expect((await followups.claim(dto)).claimed).toBe(false);
    expect(await db.getRepository(LeadEvent).countBy({ leadId: dto.leadId, type: 'REBOOK_INVITE_SKIPPED' })).toBe(1);
  });

  it('FE-46: missing email is logged and legacy visits with no known attendance date stay excluded', async () => {
    const { dto, due } = await missedVisit();
    await db.getRepository(Viewing).update(dto.viewingId, { noShowAt: null });
    expect(await due()).toHaveLength(0);
    await db.getRepository(Viewing).update(dto.viewingId, { noShowAt: new Date() });
    await db.getRepository(Lead).update(dto.leadId, { email: null });
    expect(await due()).toHaveLength(1);
    expect(await followups.claim(dto)).toMatchObject({ claimed: false, reason: 'Khách không có email' });
    expect(await due()).toHaveLength(0);
  });

  // ---- Task 2.4: FE-54 + SOLD + cancelled/rescheduled in L2 ----
  it('2.4: blocks L2 REMINDER on SOLD (before scan & after claim), cancelled, rescheduled, and enforces exact FE-54 24h boundary', async () => {
    const lead = await db.getRepository(Lead).save({
      name: 'Khách L2',
      phone: '0901000005',
      email: 'l2@example.test',
      status: 'CONFIRMED',
      assignedUserId: sale.id,
      assignedAt: ago(1),
      createdAt: ago(1),
    });
    const viewingTime = new Date(Date.now() + 6 * HOUR);
    const viewing = await db.getRepository(Viewing).save({
      leadId: lead.id,
      propertyId: property.id,
      viewingTime,
      status: 'NEW',
      manageToken: 'tok-l2-test',
    });

    const isSelected = async () => {
      const rows = await db.query(FOLLOWUP_SELECTOR_SQL);
      return rows.some((r: any) => r.type === 'REMINDER' && r.lead_id === lead.id && r.viewing_id === viewing.id);
    };

    // 1. Property SOLD before scan -> excluded from selector & claim
    await db.getRepository(Property).update(property.id, { status: 'SOLD' });
    expect(await isSelected()).toBe(false);
    expect((await followups.claim({
      leadId: lead.id, viewingId: viewing.id, viewingTime: viewingTime.toISOString(), type: 'REMINDER', owner: 'w1',
    })).claimed).toBe(false);

    // 2. Property AVAILABLE -> claimed, then SOLD before start -> blocked at start!
    await db.getRepository(Property).update(property.id, { status: 'AVAILABLE' });
    expect(await isSelected()).toBe(true);
    const claimed = await followups.claim({
      leadId: lead.id, viewingId: viewing.id, viewingTime: viewingTime.toISOString(), type: 'REMINDER', owner: 'w1',
    });
    expect(claimed.claimed).toBe(true);
    await db.getRepository(Property).update(property.id, { status: 'SOLD' });
    expect(await followups.start(claimed.taskId!, claimed.token!)).toMatchObject({ allowed: false });

    // Reset task & property for FE-54 boundary checks
    await db.getRepository(FollowupTask).delete(claimed.taskId!);
    await db.getRepository(Property).update(property.id, { status: 'AVAILABLE' });

    // 3. Confirmation 1ms inside 24h window -> suppressed
    const evInside = await db.getRepository(LeadEvent).save({
      leadId: lead.id,
      type: 'VIEWING_CONFIRMATION_SENT',
      note: buildViewingConfirmationNote(viewing.id, viewingTime),
      createdAt: new Date(viewingTime.getTime() - 24 * HOUR + 1),
    });
    expect(await isSelected()).toBe(false);

    // 4. Confirmation at exact 24h boundary -> NOT suppressed (due!)
    await db.getRepository(LeadEvent).update(evInside.id, {
      createdAt: new Date(viewingTime.getTime() - 24 * HOUR),
    });
    expect(await isSelected()).toBe(true);

    // 5. Confirmation for an OLD time does NOT block the rescheduled viewing time
    const newTime = new Date(Date.now() + 8 * HOUR);
    await db.getRepository(LeadEvent).update(evInside.id, {
      createdAt: new Date(Date.now() - 10 * 60_000),
      note: buildViewingConfirmationNote(viewing.id, viewingTime),
    });
    await db.getRepository(Viewing).update(viewing.id, { viewingTime: newTime });
    expect(await isSelected()).toBe(true);
    const [snap]: FollowupSnapshot[] = await db.query(FOLLOWUP_SNAPSHOT_SQL, [lead.id, 'REMINDER:%', viewing.id]);
    expect(isFollowupDue(snap, 'REMINDER', new Date())).toBe(true);

    // 6. Cancelled viewing -> blocked
    await db.getRepository(Viewing).update(viewing.id, { status: 'CANCELLED' });
    expect(await isSelected()).toBe(false);
  });

  // ---- Task 2.5: Customer reschedule request task ----
  it('2.5: creates/updates one open reschedule task with assignee & deadline, pauses old reminder, resumes after resolve', async () => {
    // Unassigned lead -> fallback to manager
    const lead = await db.getRepository(Lead).save({
      name: 'Khách đổi giờ',
      phone: '0901000006',
      email: 'resched@example.test',
      status: 'CONFIRMED',
      assignedUserId: null,
      assignedAt: null,
      createdAt: ago(1),
    });
    const viewingTime = new Date(Date.now() + 5 * HOUR);
    const viewing = await db.getRepository(Viewing).save({
      leadId: lead.id,
      propertyId: property.id,
      viewingTime,
      status: 'NEW',
      manageToken: 'tok-resched-001',
    });

    const isReminderSelected = async () => {
      const rows = await db.query(FOLLOWUP_SELECTOR_SQL);
      return rows.some((r: any) => r.type === 'REMINDER' && r.lead_id === lead.id && r.viewing_id === viewing.id);
    };

    expect(await isReminderSelected()).toBe(true);

    // First reschedule request -> creates 1 OPEN task assigned to manager with working-hours dueAt
    const first = await viewings.customerRescheduleRequest(viewing.manageToken!, 'Chiều mai giúp mình');
    expect(first.assignedUserId).toBe(manager.id);
    expect(first.requestCount).toBe(1);
    expect(new Date(first.dueAt!).getTime()).toBeGreaterThan(Date.now());

    // Repeat request -> updates SAME open task (still 1 row, requestCount = 2)
    const second = await viewings.customerRescheduleRequest(viewing.manageToken!, 'Hoặc tối mai nhé');
    expect(second.taskId).toBe(first.taskId);
    expect(second.requestCount).toBe(2);
    expect(await db.getRepository(ViewingRescheduleTask).countBy({ viewingId: viewing.id, status: 'OPEN' })).toBe(1);

    // While OPEN, old-time reminder is paused in BOTH selector and claim
    expect(await isReminderSelected()).toBe(false);
    expect((await followups.claim({
      leadId: lead.id, viewingId: viewing.id, viewingTime: viewingTime.toISOString(), type: 'REMINDER', owner: 'w2',
    })).claimed).toBe(false);

    // After staff resolves task, current viewing is evaluated normally by L2 again!
    await viewings.resolveRescheduleTask(viewing.id, { note: 'Khách xác nhận giữ giờ cũ' }, {
      id: manager.id, email: manager.email, name: manager.name, role: 'MANAGER',
    });
    expect(await db.getRepository(ViewingRescheduleTask).countBy({ viewingId: viewing.id, status: 'OPEN' })).toBe(0);
    expect(await isReminderSelected()).toBe(true);
  });
});
