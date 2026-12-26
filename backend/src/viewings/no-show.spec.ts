import { Lead } from '../leads/entities/lead.entity';
import { LeadEvent } from '../leads/entities/lead-event.entity';
import { Viewing } from './entities/viewing.entity';
import { ViewingRescheduleTask } from './entities/viewing-reschedule-task.entity';
import { ViewingsService } from './viewings.service';

const sale = { id: 7, name: 'Sale', role: 'SALE', email: 'sale@example.invalid' } as const;
const close = { outcome: 'NO_SHOW', next: 'CLOSE' };
const visit = { id: 8, leadId: 21, status: 'NEW', viewingTime: new Date('2026-11-10T02:00:00Z') };
const marked = new Date('2026-11-10T05:15:00Z');

function setup(attended = false) {
  const current = { id: 21, status: 'CONFIRMED', assignedUserId: sale.id };
  const locked = { ...visit };
  const leads = { findOne: async () => current, save: jest.fn(async (lead: typeof current) => lead) };
  const views = { findOne: async () => locked, update: jest.fn(), existsBy: async () => attended };
  const events = { save: jest.fn() };
  const requests = { update: jest.fn() };
  const repos = new Map<unknown, unknown>([
    [Lead, leads], [Viewing, views], [LeadEvent, events], [ViewingRescheduleTask, requests],
  ]);
  const em = { connection: { hasMetadata: () => true }, getRepository: (entity: unknown) => repos.get(entity) };
  const manager = { transaction: jest.fn((work: (m: typeof em) => Promise<unknown>) => work(em)) };
  const service = new ViewingsService(
    { findOne: async () => visit, manager } as never, {} as never, {} as never, {} as never,
    { findOneFor: async () => ({ id: 21, status: 'CONFIRMED', assignedUserId: sale.id }) } as never, {} as never, {} as never,
  );
  return { service, current, locked, leads, views, events, requests, manager };
}

describe('FE-46 attendance', () => {
  beforeEach(() => { jest.useFakeTimers().setSystemTime(marked); });
  afterEach(() => { jest.useRealTimers(); });

  it.each([[false, 'CONSULTING'], [true, 'VIEWED']] as const)(
    'stores attendance time separately from scheduled time, attended=%s -> %s',
    async (attended, status) => {
      const { service, manager, views, events, requests } = setup(attended);
      await expect(service.recordAttendance(8, close, sale)).resolves.toMatchObject({ id: 21, status });
      expect(manager.transaction).toHaveBeenCalledTimes(1);
      expect(views.update).toHaveBeenCalledWith(8, { status: 'NO_SHOW', noShowAt: marked });
      expect(requests.update).toHaveBeenCalledWith({ viewingId: 8, status: 'OPEN' },
        expect.objectContaining({ status: 'CANCELLED' }));
      expect(events.save).toHaveBeenCalledWith([
        expect.objectContaining({ leadId: 21, actorUserId: sale.id, type: 'VIEWING_NO_SHOW' }),
        expect.objectContaining({ leadId: 21, type: 'STATUS_CHANGED', note: expect.stringContaining(status) }),
      ]);
    },
  );

  it.each(['another attendance', 'rescheduled', 'deposit'])('rejects a stale attendance after %s', async change => {
    const { service, current, locked, views, leads, events } = setup();
    if (change === 'another attendance') locked.status = 'NO_SHOW';
    if (change === 'rescheduled') locked.viewingTime = new Date(visit.viewingTime.getTime() + 60_000);
    if (change === 'deposit') current.status = 'DEPOSIT';
    await expect(service.recordAttendance(8, close, sale)).rejects.toThrow('đã thay đổi');
    expect(views.update).not.toHaveBeenCalled();
    expect(leads.save).not.toHaveBeenCalled();
    expect(events.save).not.toHaveBeenCalled();
  });
});
