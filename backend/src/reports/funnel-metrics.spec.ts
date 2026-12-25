import { buildFunnelMetrics } from './funnel-metrics';

const DAY = 86_400_000;
const HOUR = 3_600_000;

describe('L4 funnel metrics (harden-core-n8n-workflows 6.1 & 6.2)', () => {
  const from = new Date('2026-12-01T00:00:00+07:00');
  const to = new Date('2026-12-08T00:00:00+07:00');
  const matureAsOf = new Date('2026-12-16T08:00:00+07:00');

  it('6.1: example 2 new leads + 3 approved in period -> 3 approved activity & 50% cohort rate (never 150%)', () => {
    const res = buildFunnelMetrics(
      {
        leads: [
          { id: 1, createdAt: new Date('2026-12-02T09:00:00+07:00') },
          { id: 2, createdAt: new Date('2026-12-03T10:00:00+07:00') },
        ],
        events: [
          // Lead 1 (in cohort): approved within 7 days (even approved twice -> counted once!)
          { leadId: 1, type: 'APPROVED', note: 'Lần 1', createdAt: new Date('2026-12-04T09:00:00+07:00') },
          { leadId: 1, type: 'APPROVED', note: 'Duyệt lặp', createdAt: new Date('2026-12-05T09:00:00+07:00') },
          // Older leads 98, 99 (created before period): approved during period!
          { leadId: 98, type: 'APPROVED', note: 'Khách cũ 1', createdAt: new Date('2026-12-02T14:00:00+07:00') },
          { leadId: 99, type: 'APPROVED', note: 'Khách cũ 2', createdAt: new Date('2026-12-06T11:00:00+07:00') },
        ],
        viewings: [],
        contracts: [],
      },
      from,
      to,
      matureAsOf,
    );

    expect(res.activity.newLeads).toBe(2);
    expect(res.activity.approvedLeads).toBe(3);
    expect(res.cohort.status).toBe('READY');
    expect(res.cohort.cohortSize).toBe(2);
    expect(res.cohort.approved).toEqual({ count: 1, rate: 50 });
  });

  it('6.1: handles empty period (NO_DATA) and incomplete 7-day window (INCOMPLETE_WINDOW)', () => {
    const empty = buildFunnelMetrics({ leads: [], events: [], viewings: [], contracts: [] }, from, to, matureAsOf);
    expect(empty.cohort.status).toBe('NO_DATA');
    expect(empty.cohort.approved.rate).toBeNull();

    const immature = buildFunnelMetrics(
      {
        leads: [{ id: 1, createdAt: new Date('2026-12-07T12:00:00+07:00') }],
        events: [{ leadId: 1, type: 'APPROVED', note: null, createdAt: new Date('2026-12-07T15:00:00+07:00') }],
        viewings: [],
        contracts: [],
      },
      from,
      to,
      new Date('2026-12-10T08:00:00+07:00'), // < to + 7d
    );
    expect(immature.cohort.status).toBe('INCOMPLETE_WINDOW');
    expect(immature.cohort.approved.rate).toBeNull();
    expect(immature.cohort.approved.count).toBe(1);
  });

  it('6.1: enforces exact period boundaries and 7-day observation window', () => {
    const tLead = new Date(from.getTime()); // exactly at from -> included
    const res = buildFunnelMetrics(
      {
        leads: [
          { id: 1, createdAt: tLead },
          { id: 2, createdAt: new Date(to.getTime() - 1) }, // 1ms before to -> included
          { id: 3, createdAt: new Date(to.getTime()) }, // exactly at to -> excluded
        ],
        events: [
          // Lead 1 approved at exact 7-day boundary -> counted in cohort!
          { leadId: 1, type: 'APPROVED', note: null, createdAt: new Date(tLead.getTime() + 7 * DAY) },
          // Lead 2 approved 1ms past 7-day boundary -> NOT counted in cohort!
          { leadId: 2, type: 'APPROVED', note: null, createdAt: new Date(to.getTime() - 1 + 7 * DAY + 1) },
        ],
        viewings: [],
        contracts: [],
      },
      from,
      to,
      new Date(to.getTime() + 8 * DAY),
    );
    expect(res.activity.newLeads).toBe(2);
    expect(res.cohort.status).toBe('READY');
    expect(res.cohort.approved).toEqual({ count: 1, rate: 50 });
  });

  it('6.2: separates contract created, signed, and confirmed deposit received (signed without depositReceivedAt is NOT counted as confirmed deposit)', () => {
    const t1 = new Date(from.getTime() + 2 * HOUR);
    const tSign = new Date(from.getTime() + 24 * HOUR);
    const tDeposit = new Date(from.getTime() + 48 * HOUR);

    const res = buildFunnelMetrics(
      {
        leads: [{ id: 10, createdAt: t1 }, { id: 11, createdAt: t1 }],
        events: [],
        viewings: [],
        contracts: [
          // Contract 1: created & signed, deposit NOT yet confirmed!
          {
            id: 1,
            leadId: 10,
            status: 'SIGNED',
            depositAmount: 100_000_000,
            createdAt: t1,
            signedAt: tSign,
            depositReceivedAt: null,
          },
          // Contract 2: created, signed, AND deposit confirmed!
          {
            id: 2,
            leadId: 11,
            status: 'SIGNED',
            depositAmount: 250_000_000,
            createdAt: t1,
            signedAt: tSign,
            depositReceivedAt: tDeposit,
          },
          // Contract 3: drafted only (not signed, not confirmed)
          {
            id: 3,
            leadId: 99,
            status: 'PENDING_APPROVAL',
            depositAmount: 50_000_000,
            createdAt: t1,
            signedAt: null,
            depositReceivedAt: null,
          },
        ],
      },
      from,
      to,
      matureAsOf,
    );

    expect(res.activity.contractsCreated).toBe(3);
    expect(res.activity.contractsSigned).toBe(2);
    expect(res.activity.signedDepositAmount).toBe(350_000_000);
    expect(res.activity.depositsConfirmed).toBe(1);
    expect(res.activity.confirmedDepositAmount).toBe(250_000_000);
    expect(res.cohort.signed).toEqual({ count: 2, rate: 100 });
    expect(res.cohort.depositConfirmed).toEqual({ count: 1, rate: 50 });
  });

  it('counts viewed customers by attended viewings only, and signings by signed_at even after a later cancellation', () => {
    const t = new Date(from.getTime() + 2 * HOUR);
    const res = buildFunnelMetrics(
      {
        leads: [{ id: 1, createdAt: t }],
        // Khách đã xem một lần, buổi sau bị huỷ: lead về VIEWED nhưng tuần này không có buổi nào có đến
        events: [{ leadId: 1, type: 'STATUS_CHANGED', note: 'CONFIRMED -> VIEWED: Khách tự huỷ lịch', createdAt: t }],
        viewings: [{ id: 1, leadId: 1, status: 'CANCELLED', viewingTime: t }],
        contracts: [{ id: 1, leadId: 1, status: 'CANCELLED', depositAmount: 100, createdAt: t, signedAt: t, depositReceivedAt: null }],
      },
      from,
      to,
      matureAsOf,
    );
    expect(res.activity.viewedLeads).toBe(0);
    expect(res.cohort.viewed.count).toBe(0);
    expect(res.activity.contractsSigned).toBe(1);
    expect(res.activity.signedDepositAmount).toBe(100);
  });
});
