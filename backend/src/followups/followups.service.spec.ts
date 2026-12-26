import { FollowupsService } from './followups.service';
import { FollowupTask } from './followup-task.entity';
import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Viewing } from '../viewings/entities/viewing.entity';
import { isFollowupDue, type FollowupSnapshot } from './followup-policy';

const now = new Date('2026-11-03T08:00:00Z');
const snapshot = (overrides = {}): FollowupSnapshot => ({
  email: 'test@example.invalid',
  status: 'CONFIRMED', viewing_status: 'NEW', level: 'WARM', consent_marketing: true,
  created_at: new Date(now.getTime() - 4 * 86400000), viewing_time: new Date(now.getTime() + 5 * 3600000),
  reminder_sent: false, feedback_asked: false, feedback_asked_at: null,
  has_feedback: false, nurture_started: false, staff_nudged: false, cooling_down: false,
  attendance_check_sent: false, attendance_check_at: null, attendance_escalated: false,
  ...overrides,
});

describe('Follow-up eligibility', () => {
  const absent = snapshot({
    status: 'CONSULTING', viewing_status: 'NO_SHOW', property_status: 'AVAILABLE',
    viewing_time: new Date(now.getTime() - 5 * 3600000), no_show_at: now,
    consent_marketing: false, has_open_viewing: false, rebook_sent: false,
  });

  it('FE-46 uses the time of attendance, not the scheduled start or marketing consent', () => {
    expect(isFollowupDue(absent, 'REBOOK_INVITE', now)).toBe(true);
    expect(isFollowupDue({ ...absent, status: 'VIEWED' }, 'REBOOK_INVITE', new Date(+now + 7200000))).toBe(true);
    expect(isFollowupDue(absent, 'REBOOK_INVITE', new Date(+now + 7200001))).toBe(false);
  });

  it.each([
    { no_show_at: null }, { no_show_at: 'invalid' }, { no_show_at: new Date(+now + 1) },
    { viewing_status: 'ATTENDED' }, { viewing_status: 'NEW' }, { viewing_status: 'CANCELLED' },
    { status: 'LOST' }, { status: 'SIGNED' }, { status: 'DEPOSIT' }, { has_open_viewing: true },
    { property_status: 'SOLD' }, { property_status: 'RESERVED' }, { property_status: null },
    { email: null }, { email: '  ' }, { rebook_sent: true }, { cooling_down: true },
  ])('FE-46 blocks invalid invitations %j', change => {
    expect(isFollowupDue({ ...absent, ...change }, 'REBOOK_INVITE', now)).toBe(false);
  });

  it.each(['HOT', 'WARM', 'COLD'])('reminds a confirmed %s lead', level => {
    expect(isFollowupDue(snapshot({ level }), 'REMINDER', now)).toBe(true);
  });
  it('does not remind twice or remind a past viewing', () => {
    expect(isFollowupDue(snapshot({ reminder_sent: true }), 'REMINDER', now)).toBe(false);
    expect(isFollowupDue(snapshot({ viewing_time: new Date(now.getTime() - 1) }), 'REMINDER', now)).toBe(false);
  });
  it('FE-54 & harden L2: suppresses reminder on confirmation evidence, SOLD property, or open reschedule task', () => {
    expect(isFollowupDue(snapshot({ confirmation_covers_reminder: true }), 'REMINDER', now)).toBe(false);
    expect(isFollowupDue(snapshot({ confirmation_covers_reminder: false }), 'REMINDER', now)).toBe(true);
    expect(isFollowupDue(snapshot({ property_status: 'SOLD' }), 'REMINDER', now)).toBe(false);
    expect(isFollowupDue(snapshot({ property_status: 'AVAILABLE' }), 'REMINDER', now)).toBe(true);
    expect(isFollowupDue(snapshot({ has_open_reschedule_request: true }), 'REMINDER', now)).toBe(false);
    expect(isFollowupDue(snapshot({ has_open_reschedule_request: false }), 'REMINDER', now)).toBe(true);
  });
  it('asks feedback and excludes an already submitted response', () => {
    const s = snapshot({ status: 'VIEWED', viewing_status: 'ATTENDED', viewing_time: new Date(now.getTime() - 3 * 3600000) });
    expect(isFollowupDue(s, 'FEEDBACK', now)).toBe(true);
    expect(isFollowupDue({ ...s, has_feedback: true }, 'FEEDBACK', now)).toBe(false);
  });
  it.each(['WARM_NUDGE', 'HOT_NUDGE', 'COLD_NURTURE'] as const)('stops legacy marketing type %s completely', type => {
    const s = snapshot({ status: 'VIEWED', viewing_status: 'ATTENDED', level: type === 'HOT_NUDGE' ? 'HOT' : type === 'COLD_NURTURE' ? 'COLD' : 'WARM', feedback_asked: true, feedback_asked_at: new Date(now.getTime() - 4 * 86400000) });
    expect(isFollowupDue(s, type, now)).toBe(false);
  });
  it.each(['HOT', 'WARM', 'COLD', null])('escalates overdue %s leads by assignment even without an appointment', level => {
    const s = snapshot({ status: 'CONSULTING', level, viewing_time: null, assigned_at: new Date(now.getTime()-3*3600000), response_due_at: new Date(now.getTime()-1), first_response_at: null });
    expect(isFollowupDue(s, 'STAFF_NUDGE', now)).toBe(true);
    expect(isFollowupDue({ ...s, response_due_at: new Date(now.getTime()+1) }, 'STAFF_NUDGE', now)).toBe(false);
    expect(isFollowupDue({ ...s, first_response_at: now }, 'STAFF_NUDGE', now)).toBe(false);
    expect(isFollowupDue({ ...s, status: 'SIGNED' }, 'STAFF_NUDGE', now)).toBe(false);
    expect(isFollowupDue({ ...s, staff_nudged: true }, 'STAFF_NUDGE', now)).toBe(false);
  });
  it('never routes legacy HOT_NUDGE or COLD_NURTURE', () => {
    for (const [type, level] of [['HOT_NUDGE', 'HOT'], ['COLD_NURTURE', 'COLD']] as const) {
      const s = snapshot({ status: 'VIEWED', viewing_status: 'ATTENDED', level, feedback_asked_at: new Date(now.getTime() - 73 * 3600000) });
      expect(isFollowupDue(s, type, now)).toBe(false);
    }
  });
  it('expires only NEW appointments in the past, or resumes its own expiry notice', () => {
    const s = snapshot({ status: 'NEW', viewing_time: new Date(now.getTime() - 1) });
    expect(isFollowupDue(s, 'EXPIRE_LEAD', now)).toBe(true);
    for (const change of [{ status: 'CONFIRMED' }, { status: 'DEPOSIT' }, { viewing_status: 'CANCELLED' }, { viewing_time: now }, { viewing_time: null }, { viewing_time: 'invalid' }])
      expect(isFollowupDue({ ...s, ...change } as FollowupSnapshot, 'EXPIRE_LEAD', now)).toBe(false);
    const closed = { ...s, status: 'LOST', lost_reason: 'EXPIRED', viewing_status: 'CANCELLED' };
    expect(isFollowupDue(closed, 'EXPIRE_LEAD', now)).toBe(false);
    expect(isFollowupDue({ ...closed, expired_for_schedule: true }, 'EXPIRE_LEAD', now)).toBe(true);
  });
  it('asks staff to confirm attendance instead of treating elapsed time as attendance', () => {
    const s = snapshot({ viewing_time: new Date(now.getTime() - 25 * 3600000) });
    expect(isFollowupDue(s, 'FEEDBACK', now)).toBe(false);
    expect(isFollowupDue(s, 'ATTENDANCE_CHECK', now)).toBe(true);
    expect(isFollowupDue({ ...s, attendance_check_sent: true }, 'ATTENDANCE_CHECK', now)).toBe(false);
    expect(isFollowupDue({ ...s, viewing_status: 'CANCELLED' }, 'ATTENDANCE_CHECK', now)).toBe(false);
    expect(isFollowupDue({ ...s, status: 'VIEWED', viewing_status: 'NEW' }, 'FEEDBACK', now)).toBe(false);
  });
  it('escalates only after the current schedule attendance reminder is over 24 hours old', () => {
    const s = snapshot({ attendance_check_at: new Date(now.getTime() - 25 * 3600000) });
    expect(isFollowupDue(s, 'ATTENDANCE_ESCALATE', now)).toBe(true);
    for (const change of [{ attendance_check_at: null }, { attendance_check_at: now }, { attendance_escalated: true }, { viewing_status: 'ATTENDED' }, { status: 'LOST' }])
      expect(isFollowupDue({ ...s, ...change }, 'ATTENDANCE_ESCALATE', now)).toBe(false);
  });
});

describe('Follow-up task lifecycle', () => {
  let tasks: FollowupTask[];
  let events: Partial<LeadEvent>[];
  let service: FollowupsService;
  let current: FollowupSnapshot & { viewing_id: number };
  let notify: jest.Mock;
  let leadStatus: string;
  const dto = { leadId: 22, viewingId: 6, viewingTime: '2026-11-03T13:00:00.000Z', type: 'REMINDER' as const, owner: 'execution-1' };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
    tasks = []; events = []; current = { ...snapshot(), viewing_id: 6 }; leadStatus = 'CONFIRMED';
    const repo = {
      create: (value: Partial<FollowupTask>) => ({ ...value }),
      findOne: async ({ where }: any) => tasks.find(t => where.id ? t.id === where.id : t.taskKey === where.taskKey) ?? null,
      findOneOrFail: async ({ where }: any) => tasks.find(t => t.id === where.id),
      save: async (task: FollowupTask) => { if (!task.id) { task.id = tasks.length + 1; tasks.push(task); } return task; },
    };
    const manager = {
      query: async (sql: string) => sql.startsWith('SELECT id FROM leads') ? [{ id: 22 }] : [current],
      getRepository: (entity: any) => entity === FollowupTask ? repo : entity === LeadEvent ? {
        save: async (event: Partial<LeadEvent>) => {
          events.push(event);
          if (event.type === 'LEAD_EXPIRED') current.expired_for_schedule = true;
          return event;
        },
      } : entity === Lead ? {
        update: async (where: any, values: any) => {
          if (typeof where === 'object' && where.status !== leadStatus) return { affected: 0 };
          if (values.status) { leadStatus = values.status; current.status = values.status; }
          if (values.lostReason) current.lost_reason = values.lostReason;
          return { affected: 1 };
        },
      } : entity === Viewing ? {
        update: async (_where: any, values: any) => { current.viewing_status = values.status; return { affected: 1 }; },
      } : null,
    };
    notify = jest.fn().mockResolvedValue(undefined);
    service = new FollowupsService({ transaction: async (fn: any) => fn(manager) } as any, { notifyFollowupStatusChanged: notify } as any);
  });
  afterEach(() => jest.useRealTimers());

  const invite = { ...dto, type: 'REBOOK_INVITE' as const, viewingTime: new Date(+now - 5 * 3600000).toISOString() };
  function prepareAbsent() {
    current = { ...snapshot(), viewing_id: 6, viewing_time: invite.viewingTime, viewing_status: 'NO_SHOW',
      status: 'VIEWED', no_show_at: now, property_status: 'AVAILABLE', has_open_viewing: false };
  }

  it('FE-46 sends once per visit and resumes metadata after expiry without sending twice', async () => {
    prepareAbsent();
    const a = await service.claim(invite);
    expect(a.claimed).toBe(true);
    expect((await service.claim({ ...invite, owner: 'another' })).claimed).toBe(false);
    current.email = 'updated@example.invalid';
    const start = await service.start(a.taskId!, a.token!);
    expect(start).toMatchObject({ allowed: true, email: current.email });
    expect(tasks[0].result.delivery).toMatchObject({ channel: 'EMAIL', recipientMasked: 'up***@example.invalid' });
    await service.actionDone(a.taskId!, { token: a.token!, receipt: 'receipt-1' });
    jest.setSystemTime(+now + 3 * 3600000);
    const recovery = await service.claim({ ...invite, owner: 'recovery' });
    expect(recovery.resume).toBe(true);
    await service.complete(recovery.taskId!, recovery.token!);
    await service.complete(recovery.taskId!, recovery.token!);
    expect((await service.claim(invite)).claimed).toBe(false);
    expect(events.map(e => e.type)).toEqual(['REBOOK_INVITE_SENT']);
    current.viewing_id = 7;
    current.no_show_at = new Date();
    expect((await service.claim({ ...invite, viewingId: 7 })).claimed).toBe(true);
    expect(tasks).toHaveLength(2);
  });

  it.each([{ email: null }, { status: 'LOST' }, { property_status: 'SOLD' }, { has_open_viewing: true }])(
    'FE-46 records a single skip before claim %j', async change => {
      prepareAbsent();
      Object.assign(current, change);
      expect((await service.claim(invite)).claimed).toBe(false);
      expect((await service.claim(invite)).claimed).toBe(false);
      expect(tasks[0].state).toBe('CANCELLED');
      expect(events.map(e => e.type)).toEqual(['REBOOK_INVITE_SKIPPED']);
    });

  it.each([{ status: 'DEPOSIT' }, { status: 'SIGNED' }, { has_open_viewing: true },
    { email: '' }, { property_status: 'RESERVED' }, { no_show_at: new Date(+now - 7200001) }])(
    'FE-46 rechecks before SMTP and never reopens a skip %j', async change => {
      prepareAbsent();
      const a = await service.claim(invite);
      Object.assign(current, change);
      expect(await service.start(a.taskId!, a.token!)).toMatchObject({ allowed: false, skipped: true });
      await service.fail(a.taskId!, { token: a.token!, error: 'late error' });
      expect((await service.claim(invite)).claimed).toBe(false);
      expect(events.map(e => e.type)).toEqual(['REBOOK_INVITE_SKIPPED']);
    });

  it('FE-46 requires review after uncertain delivery', async () => {
    prepareAbsent();
    const a = await service.claim(invite);
    await service.start(a.taskId!, a.token!);
    expect(await service.fail(a.taskId!, { token: a.token!, error: 'SMTP timeout' })).toEqual({ state: 'REVIEW' });
    expect((await service.claim(invite)).claimed).toBe(false);
    expect(events.some(e => e.type === 'REBOOK_INVITE_SENT')).toBe(false);
  });

  it('allows one owner, reuses claim retries and rejects a second execution', async () => {
    const a = await service.claim(dto);
    const b = await service.claim(dto);
    expect(b).toEqual(a);
    expect((await service.claim({ ...dto, owner: 'execution-2' })).claimed).toBe(false);
    expect(tasks).toHaveLength(1);
  });
  it('closes an expired lead atomically at claim, then sends only one manager notice', async () => {
    leadStatus = 'NEW';
    current = { ...current, status: 'NEW', viewing_time: new Date(now.getTime() - 3600000) };
    const request = { ...dto, type: 'EXPIRE_LEAD' as const, viewingTime: new Date(current.viewing_time).toISOString() };
    const a = await service.claim(request);
    expect(a.claimed).toBe(true);
    expect(leadStatus).toBe('LOST');
    expect(current.lost_reason).toBe('EXPIRED');
    expect(current.viewing_status).toBe('CANCELLED');
    expect(events.filter(e => e.type === 'LEAD_EXPIRED')).toHaveLength(1);
    expect(notify).toHaveBeenCalledWith(22);
    // Lỗi trước gửi vẫn không mở lại lead; nhận lại tác vụ chỉ để báo quản lý.
    await service.fail(a.taskId!, { token: a.token!, error: 'Property service unavailable' });
    jest.setSystemTime(new Date(now.getTime() + 7 * 3600000));
    const b = await service.claim({ ...request, owner: 'retry' });
    expect(b.claimed).toBe(true);
    expect((await service.start(b.taskId!, b.token!)).allowed).toBe(true);
    await service.actionDone(b.taskId!, { token: b.token! });
    await service.complete(b.taskId!, b.token!);
    await service.complete(b.taskId!, b.token!);
    expect(events.filter(e => e.type === 'LEAD_EXPIRED')).toHaveLength(1);
    expect(events.filter(e => e.type === 'LEAD_EXPIRED_NOTIFIED')).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it('does not expire a lead approved or rescheduled before claim', async () => {
    expect((await service.claim({ ...dto, type: 'EXPIRE_LEAD' })).claimed).toBe(false);
    current.status = 'NEW'; current.viewing_time = new Date(now.getTime() + 3600000);
    expect((await service.claim({ ...dto, type: 'EXPIRE_LEAD' })).claimed).toBe(false);
    expect(events).toHaveLength(0);
  });
  it.each(['WARM_NUDGE', 'HOT_NUDGE', 'COLD_NURTURE'] as const)('refuses to claim retired marketing task %s', async type => {
    current = { ...current, status: 'VIEWED', viewing_status: 'ATTENDED', level: 'WARM', feedback_asked_at: new Date(now.getTime() - 4 * 86400000) };
    expect((await service.claim({ ...dto, type })).claimed).toBe(false);
    expect(tasks).toHaveLength(0);
  });
  it('rechecks SOLD, confirmation evidence, and open reschedule request before starting REMINDER', async () => {
    const a = await service.claim(dto);
    expect(a.claimed).toBe(true);
    current.property_status = 'SOLD';
    expect((await service.start(a.taskId!, a.token!)).allowed).toBe(false);
    current.property_status = 'AVAILABLE';
    current.confirmation_covers_reminder = true;
    expect((await service.start(a.taskId!, a.token!)).allowed).toBe(false);
    current.confirmation_covers_reminder = false;
    current.has_open_reschedule_request = true;
    expect((await service.start(a.taskId!, a.token!)).allowed).toBe(false);
    current.has_open_reschedule_request = false;
    expect((await service.start(a.taskId!, a.token!)).allowed).toBe(true);
  });
  it('requires an action checkpoint and completes exactly once', async () => {
    const a = await service.claim(dto);
    await expect(service.complete(a.taskId!, a.token!)).rejects.toThrow();
    await service.start(a.taskId!, a.token!);
    await service.actionDone(a.taskId!, { token: a.token! });
    await service.complete(a.taskId!, a.token!);
    await service.complete(a.taskId!, a.token!);
    expect(events.filter(e => e.type === 'REMINDER_SENT')).toHaveLength(1);
    expect((await service.claim(dto)).claimed).toBe(false);
  });
  it('puts uncertain sends in REVIEW instead of automatically resending', async () => {
    const a = await service.claim(dto);
    await service.start(a.taskId!, a.token!);
    expect((await service.fail(a.taskId!, { token: a.token!, error: 'SMTP timeout' })).state).toBe('REVIEW');
    jest.setSystemTime(new Date(now.getTime() + 7 * 3600000));
    expect((await service.claim({ ...dto, owner: 'another' })).claimed).toBe(false);
  });
  it('reclaims expired preparation but never replays an expired started send', async () => {
    const a = await service.claim(dto);
    tasks[0].leaseUntil = new Date(0);
    const b = await service.claim({ ...dto, owner: 'another' });
    expect(b.claimed).toBe(true);
    await expect(service.start(a.taskId!, a.token!)).rejects.toThrow();
    await service.start(b.taskId!, b.token!);
    tasks[0].leaseUntil = new Date(0);
    expect((await service.claim({ ...dto, owner: 'third' })).reason).toBe('REVIEW');
  });
  it('resumes metadata finalization without sending again', async () => {
    const a = await service.claim(dto);
    await service.start(a.taskId!, a.token!);
    await service.actionDone(a.taskId!, { token: a.token! });
    await service.fail(a.taskId!, { token: a.token!, error: 'Database unavailable' });
    jest.setSystemTime(new Date(now.getTime() + 7 * 3600000));
    const b = await service.claim({ ...dto, owner: 'retry' });
    expect(b.resume).toBe(true);
    await service.complete(b.taskId!, b.token!);
    expect(events.filter(e => e.type === 'REMINDER_SENT')).toHaveLength(1);
  });
  it('creates a separate reminder task when viewing time changes', async () => {
    const a = await service.claim(dto);
    await service.start(a.taskId!, a.token!);
    await service.actionDone(a.taskId!, { token: a.token! });
    await service.complete(a.taskId!, a.token!);
    current.viewing_time = new Date(now.getTime() + 6 * 3600000);
    expect((await service.claim({ ...dto, viewingTime: new Date(current.viewing_time).toISOString(), owner: 'reschedule' })).claimed).toBe(true);
    expect(tasks).toHaveLength(2);
  });
  it('records feedback delivery without automatically changing attendance or lead status', async () => {
    current.status = 'VIEWED'; current.viewing_status = 'ATTENDED'; leadStatus = 'VIEWED';
    current.viewing_time = new Date(now.getTime() - 25 * 3600000);
    const a = await service.claim({ ...dto, type: 'FEEDBACK', viewingTime: new Date(current.viewing_time).toISOString() });
    await service.start(a.taskId!, a.token!);
    await service.actionDone(a.taskId!, { token: a.token! });
    await service.complete(a.taskId!, a.token!);
    expect(leadStatus).toBe('VIEWED');
    expect(events.map(e => e.type)).toEqual(['FEEDBACK_ASKED']);
    expect(notify).not.toHaveBeenCalled();
  });
  it('stores delivery receipt and requires reconciliation before completing a REVIEW task', async () => {
    const a = await service.claim(dto);
    await service.start(a.taskId!, a.token!, 'exec-101');
    await service.fail(a.taskId!, { token: a.token!, error: 'Lost response', phase: 'AFTER_SEND' });
    expect(tasks[0].state).toBe('REVIEW');
    await service.resolve(a.taskId!, { token: a.token!, resolution: 'delivered', receipt: '<msg-42@smtp.test>', note: 'Verified in mailpit', resolvedBy: 'Manager' });
    expect(tasks[0].state).toBe('COMPLETED');
    expect(tasks[0].result.delivery?.receipt).toBe('<msg-42@smtp.test>');
    expect(tasks[0].result.delivery?.resolutionNote).toBe('Verified in mailpit');
    expect(events.some(e => e.type === 'REMINDER_SENT' && e.note?.includes('<msg-42@smtp.test>'))).toBe(true);
  });
  it('does not mark a rescheduled future viewing as VIEWED after an old feedback send', async () => {
    current.status = 'VIEWED'; current.viewing_status = 'ATTENDED';
    current.viewing_time = new Date(now.getTime() - 25 * 3600000);
    const a = await service.claim({ ...dto, type: 'FEEDBACK', viewingTime: new Date(current.viewing_time).toISOString() });
    await service.start(a.taskId!, a.token!);
    await service.actionDone(a.taskId!, { token: a.token! });
    current.viewing_time = new Date(now.getTime() + 5 * 3600000);
    await service.complete(a.taskId!, a.token!);
    expect(leadStatus).toBe('CONFIRMED');
    expect(events.map(e => e.type)).toEqual(['FEEDBACK_ASKED']);
  });
  it.each(['ATTENDANCE_CHECK', 'ATTENDANCE_ESCALATE'] as const)('allows a new %s task after rescheduling and records its own event', async type => {
    current.viewing_time = new Date(now.getTime() - 3 * 3600000);
    current.attendance_check_at = new Date(now.getTime() - 25 * 3600000);
    const request = { ...dto, type, viewingTime: new Date(current.viewing_time).toISOString() };
    const a = await service.claim(request);
    await service.start(a.taskId!, a.token!);
    await service.actionDone(a.taskId!, { token: a.token! });
    await service.complete(a.taskId!, a.token!);
    expect(events.map(e => e.type)).toEqual([type === 'ATTENDANCE_CHECK' ? 'ATTENDANCE_CHECK_SENT' : 'ATTENDANCE_ESCALATED']);
    current.viewing_time = new Date(now.getTime() - 4 * 3600000);
    expect((await service.claim({ ...request, viewingTime: new Date(current.viewing_time).toISOString() })).claimed).toBe(true);
    expect(tasks).toHaveLength(2);
    expect(leadStatus).toBe('CONFIRMED');
  });
});
