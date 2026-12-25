import {
  buildReportBreakdowns,
  type BreakdownInput,
} from './report-breakdowns';
import { ReportBreakdownsService } from './report-breakdowns.service';

const at = (value: string) => new Date(`2026-11-${value}+07:00`);
const from = at('02T00:00:00'),
  to = at('09T00:00:00'),
  now = at('12T10:00:00');
function fixture(): BreakdownInput {
  return {
    users: [
      { id: 1, name: 'Minh', role: 'SALE' },
      { id: 2, name: 'An', role: 'SALE' },
      { id: 3, name: 'Quản lý', role: 'MANAGER' },
    ],
    properties: [
      { id: 10, name: 'Căn A', status: 'AVAILABLE' },
      { id: 20, name: 'Căn B', status: 'SOLD' },
      { id: 30, name: 'Chưa có lượt', status: 'AVAILABLE' },
    ],
    leads: [
      {
        id: 100,
        status: 'VIEWED',
        assignedUserId: 2,
        assignedAt: at('06T09:00:00'),
        responseDueAt: at('06T11:00:00'),
        firstResponseAt: at('06T10:00:00'),
      },
    ],
    assignments: [
      {
        id: 1,
        leadId: 100,
        type: 'LEAD_ASSIGNED',
        note: '1 (Minh)',
        createdAt: at('02T09:00:00'),
      },
      {
        id: 2,
        leadId: 100,
        type: 'LEAD_REASSIGNED',
        note: '1 -> 2 (An): khách muốn đổi sale',
        createdAt: at('06T09:00:00'),
      },
    ],
    viewings: [
      {
        id: 1,
        leadId: 100,
        propertyId: 10,
        status: 'ATTENDED',
        viewingTime: at('03T09:00:00'),
      },
      {
        id: 2,
        leadId: 100,
        propertyId: 10,
        status: 'ATTENDED',
        viewingTime: at('04T09:00:00'),
      },
      {
        id: 3,
        leadId: 100,
        propertyId: 20,
        status: 'ATTENDED',
        viewingTime: at('07T09:00:00'),
      },
      { id: 4, leadId: 100, propertyId: 20, status: 'NEW', viewingTime: to },
    ],
    feedbacks: [
      {
        id: 1,
        leadId: 100,
        viewingId: 1,
        submittedAt: at('08T09:00:00'),
        rating: 2,
        interest: 'OTHER',
        comment: 'Giá cao nhưng vị trí tốt',
      },
      {
        id: 2,
        leadId: 100,
        viewingId: 3,
        submittedAt: at('08T10:00:00'),
        rating: 5,
        interest: 'DEPOSIT',
        comment: 'Hợp ý',
      },
    ],
    contracts: [
      {
        id: 1,
        leadId: 100,
        propertyId: 10,
        createdAt: at('05T09:00:00'),
        signedAt: null,
      },
      {
        id: 2,
        leadId: 100,
        propertyId: 20,
        createdAt: at('07T10:00:00'),
        signedAt: at('08T10:00:00'),
      },
    ],
  };
}
describe('L4: sale gọn và hiệu quả đúng căn', () => {
  it('attributes results at their own time; two viewings are one customer per sale', () => {
    const r = buildReportBreakdowns(fixture(), from, to, now);
    expect(r.sales.find((s) => s.userId === 1)).toMatchObject({
      assignedLeads: 1,
      activeLeads: 0,
      viewedLeads: 1,
      depositLeads: 1,
      signedLeads: 0,
    });
    expect(r.sales.find((s) => s.userId === 2)).toMatchObject({
      assignedLeads: 1,
      activeLeads: 1,
      respondedOnTime: 1,
      viewedLeads: 1,
      depositLeads: 1,
      signedLeads: 1,
    });
    expect(r.properties.find((p) => p.propertyId === 10)).toMatchObject({
      scheduledViewings: 2,
      uniqueVisitors: 1,
      attendedCustomers: 1,
      feedbackCount: 1,
      averageRating: 2,
      depositContracts: 1,
      signedContracts: 0,
      reasons: { PRICE: 1, LOCATION: 1 },
    });
    expect(r.properties.find((p) => p.propertyId === 20)).toMatchObject({
      scheduledViewings: 1,
      feedbackCount: 1,
      averageRating: 5,
      interestedCustomers: 1,
      signedContracts: 1,
    });
    expect(r.properties.find((p) => p.propertyId === 30)).toMatchObject({
      scheduledViewings: 0,
      feedbackCount: 0,
      averageRating: null,
    });
    expect(r.sales[0]).not.toHaveProperty('previous');
  });
  it('does not assign legacy outcomes backwards to the current owner', () => {
    const data = fixture();
    data.assignments = [];
    const r = buildReportBreakdowns(data, from, to, now);
    expect(r.sales.find((s) => s.userId === null)).toMatchObject({
      viewedLeads: 1,
      depositLeads: 1,
    });
    expect(r.sales.find((s) => s.userId === 2)?.depositLeads).toBe(1);
  });
  it('separates current overdue snapshot, closed customers and current-period responses', () => {
    const data = fixture();
    data.leads.push(
      { ...data.leads[0], id: 101, firstResponseAt: null },
      { ...data.leads[0], id: 102, status: 'LOST', firstResponseAt: null },
      { ...data.leads[0], id: 103, assignedAt: at('01T09:00:00') },
    );
    const r = buildReportBreakdowns(data, from, to, now);
    expect(r.sales.find((s) => s.userId === 2)).toMatchObject({
      respondedOnTime: 1,
      overdueUnanswered: 1,
      activeLeads: 3,
    });
  });
  it('keeps null ratings and invalid feedback mappings out of property averages', () => {
    const data = fixture();
    data.feedbacks.push(
      { ...data.feedbacks[0], id: 3, viewingId: null },
      { ...data.feedbacks[1], id: 4, leadId: 999 },
      { ...data.feedbacks[0], id: 5, rating: null, comment: null },
    );
    const r = buildReportBreakdowns(data, from, to, now);
    expect(r.dataQuality.unmappedFeedbacks).toBe(2);
    expect(r.properties[0]).toMatchObject({
      feedbackCount: 2,
      averageRating: 2,
    });
    expect(JSON.stringify(r)).not.toContain('Giá cao nhưng vị trí tốt');
  });
  it('uses half-open boundaries and does not silently parse malformed ownership history', () => {
    const data = fixture();
    data.assignments.push({
      id: 4,
      leadId: 200,
      type: 'LEAD_REASSIGNED',
      note: 'không rõ',
      createdAt: from,
    });
    data.viewings.push({
      id: 9,
      leadId: 200,
      propertyId: 10,
      viewingTime: from,
      status: 'NO_SHOW',
    });
    data.feedbacks.push({ ...data.feedbacks[0], id: 8, submittedAt: to });
    const r = buildReportBreakdowns(data, from, to, now);
    expect(r.dataQuality.unparsedAssignments).toBe(1);
    expect(r.properties[0]).toMatchObject({
      noShowViewings: 1,
      feedbackCount: 1,
    });
  });
  it('does not count corrupt response timestamps or comments without an OTHER/NONE decision', () => {
    const data = fixture();
    data.leads[0].firstResponseAt = at('05T09:00:00');
    data.feedbacks[0].interest = null;
    const r = buildReportBreakdowns(data, from, to, now);
    expect(r.sales.find((s) => s.userId === 2)?.respondedOnTime).toBe(0);
    expect(r.properties[0].reasons).toEqual({});
  });
  it('rejects invalid/reversed/oversized periods before querying the database', async () => {
    const transaction = jest.fn();
    const service = new ReportBreakdownsService({ transaction } as any);
    for (const [start, end] of [
      ['bad', 'bad'],
      [to.toISOString(), from.toISOString()],
      ['2025-01-01', '2026-11-01'],
    ]) {
      await expect(service.get(start, end)).rejects.toThrow('Kỳ báo cáo');
    }
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('FE-47: careMetrics theo phiên giao, bậc 7, STALE và lý do mất khách', () => {
  it.each([-10, 2, 10, 2000])('counts a snapshot and its event once with %i ms of skew', skew => {
    const data = fixture();
    data.assignments[1].createdAt = new Date(+data.leads[0].assignedAt! + skew);
    data.careEvents = [{ id: 9, leadId: 100, type: 'CONTACTED', note: null,
      createdAt: at('06T09:03:00') }];
    expect(buildReportBreakdowns(data, from, to, now).careMetrics).toMatchObject({
      assignmentSessions: 2, contactedSessions: 1, unreachedSessions: 1, meanContactMinutes: 3,
    });
  });

  it('preserves two actual assignment events only milliseconds apart', () => {
    const data = fixture();
    data.assignments[0].createdAt = new Date(+data.assignments[1].createdAt - 10);
    expect(buildReportBreakdowns(data, from, to, now).careMetrics.assignmentSessions).toBe(2);
  });

  it('keeps a day-7 miss when only the next owner made contact', () => {
    const data = fixture();
    data.ladderDay7Tasks = [{ leadId: 100, completedAt: at('05T12:00:00'), taskKey: 'LADDER_REACH:100:7:test' }];
    data.careEvents = [{ leadId: 100, id: 10, type: 'CONTACTED', note: null, createdAt: at('07T08:00:00') }];
    expect(buildReportBreakdowns(data, from, to, now).careMetrics.unreachedAfterDay7).toBe(1);
  });

  it.each([
    ['Chưa như mong muốn, tôi đánh giá cao', { OTHER: 1 }],
    ['Tôi đánh giá căn này có giá quá cao', { PRICE: 1 }],
    ['Nhà hư, tường ẩm', { CONDITION: 1 }],
  ] as const)('matches whole words in feedback: %s', (comment, reasons) => {
    const data = fixture();
    data.feedbacks[0].comment = comment;
    expect(buildReportBreakdowns(data, from, to, now).properties.find(p => p.propertyId === 10)?.reasons).toEqual(reasons);
  });
  it('returns zeroes and null mean for an empty period', () => {
    const r = buildReportBreakdowns(
      {
        users: [],
        properties: [],
        leads: [],
        assignments: [],
        viewings: [],
        feedbacks: [],
        contracts: [],
        careEvents: [],
        ladderDay7Tasks: [],
      },
      from,
      to,
      now,
    );
    expect(r.careMetrics).toEqual({
      version: 1,
      assignmentSessions: 0,
      contactedSessions: 0,
      unreachedSessions: 0,
      unknownSessions: 0,
      meanContactMinutes: null,
      unreachedAfterDay7: 0,
      staleClosedLeads: 0,
      lostByReason: {},
    });
  });

  it('computes K10 contact time across reassignment and deduplicates repeated contacts', () => {
    const data: BreakdownInput = {
      users: [
        { id: 1, name: 'A', role: 'SALE' },
        { id: 2, name: 'B', role: 'SALE' },
      ],
      properties: [],
      leads: [
        {
          id: 10,
          status: 'CONSULTING',
          assignedUserId: 2,
          assignedAt: at('07T10:00:00'),
          responseDueAt: null,
          firstResponseAt: null,
        },
        {
          id: 11,
          status: 'CONSULTING',
          assignedUserId: 1,
          assignedAt: at('07T14:00:00'),
          responseDueAt: null,
          firstResponseAt: null,
        },
      ],
      assignments: [
        { id: 1, leadId: 10, type: 'LEAD_ASSIGNED', note: '1 (A)', createdAt: at('07T08:00:00') },
        { id: 2, leadId: 10, type: 'LEAD_REASSIGNED', note: '1 -> 2 (B)', createdAt: at('07T10:00:00') },
        { id: 3, leadId: 11, type: 'LEAD_ASSIGNED', note: '1 (A)', createdAt: at('07T14:00:00') },
      ],
      viewings: [],
      feedbacks: [],
      contracts: [],
      careEvents: [
        { id: 10, leadId: 10, type: 'CONTACTED', note: null, createdAt: at('07T08:30:00') },
        { id: 11, leadId: 10, type: 'CONTACTED', note: null, createdAt: at('07T11:00:00') },
        { id: 12, leadId: 10, type: 'CONTACTED', note: 'duplicate', createdAt: at('07T11:00:00') },
      ],
      ladderDay7Tasks: [],
    };
    const r = buildReportBreakdowns(data, from, to, now);
    expect(r.careMetrics).toMatchObject({
      assignmentSessions: 3,
      contactedSessions: 2,
      unreachedSessions: 1,
      unknownSessions: 0,
      meanContactMinutes: 45,
    });
  });

  it('tracks unreachedAfterDay7, deduplicates stale closures and keeps latest lost reason per lead', () => {
    const data = fixture();
    data.careEvents = [
      { id: 20, leadId: 100, type: 'LEAD_STALE_CLOSED', note: 'L9 k1', createdAt: at('05T10:00:00') },
      { id: 21, leadId: 100, type: 'LEAD_STALE_CLOSED', note: 'L9 k1', createdAt: at('05T11:00:00') },
      { id: 22, leadId: 100, type: 'STATUS_CHANGED', note: 'VIEWED -> LOST: PRICE_TOO_HIGH - Cao', createdAt: at('04T09:00:00') },
      { id: 23, leadId: 100, type: 'STATUS_CHANGED', note: 'VIEWED -> LOST: STALE - Im lặng 14 ngày', createdAt: at('05T10:00:00') },
      { id: 24, leadId: 200, type: 'STATUS_CHANGED', note: 'NEW -> LOST: EXPIRED - Quá hạn', createdAt: at('06T09:00:00') },
      { id: 25, leadId: 201, type: 'STATUS_CHANGED', note: 'NEW -> LOST: NOT_DEFINED', createdAt: at('06T10:00:00') },
      { id: 26, leadId: 301, type: 'CONTACTED', note: null, createdAt: at('08T12:00:00') },
    ];
    data.ladderDay7Tasks = [
      { leadId: 300, taskKey: 'LADDER_REACH:300:7:2026-10-25', completedAt: at('04T09:00:00') },
      { leadId: 301, taskKey: 'LADDER_REACH:301:7:2026-10-25', completedAt: at('04T09:00:00') },
      { leadId: 302, taskKey: 'LADDER_REACH:302:7:2026-10-25', completedAt: to },
    ];
    const r = buildReportBreakdowns(data, from, to, now);
    expect(r.careMetrics.staleClosedLeads).toBe(1);
    expect(r.careMetrics.unreachedAfterDay7).toBe(1);
    expect(r.careMetrics.lostByReason).toEqual({
      STALE: 1,
      EXPIRED: 1,
      UNKNOWN: 1,
    });
  });

  it('never yields negative minutes when first sale missed and second sale contacted', () => {
    const data: BreakdownInput = {
      users: [
        { id: 1, name: 'A', role: 'SALE' },
        { id: 2, name: 'B', role: 'SALE' },
      ],
      properties: [],
      leads: [
        {
          id: 50,
          status: 'CONSULTING',
          assignedUserId: 2,
          assignedAt: at('07T10:00:00'),
          responseDueAt: null,
          firstResponseAt: null,
        },
      ],
      assignments: [
        { id: 1, leadId: 50, type: 'LEAD_ASSIGNED', note: '1 (A)', createdAt: at('07T08:00:00') },
        { id: 2, leadId: 50, type: 'LEAD_REASSIGNED', note: '1 -> 2 (B)', createdAt: at('07T10:00:00') },
      ],
      viewings: [],
      feedbacks: [],
      contracts: [],
      careEvents: [
        { id: 1, leadId: 50, type: 'CONTACTED', note: null, createdAt: at('07T10:20:00') },
      ],
    };
    const r = buildReportBreakdowns(data, from, to, now);
    expect(r.careMetrics).toMatchObject({
      assignmentSessions: 2,
      contactedSessions: 1,
      unreachedSessions: 1,
      meanContactMinutes: 20,
    });
  });

  const care = (patch: Partial<BreakdownInput>) =>
    buildReportBreakdowns(
      { users: [{ id: 1, name: 'A', role: 'SALE' }, { id: 2, name: 'B', role: 'SALE' }], properties: [], leads: [],
        assignments: [], viewings: [], feedbacks: [], contracts: [], ...patch },
      from, to, now,
    ).careMetrics;
  const lead = (assignedAt: Date, assignedUserId: number | null = 1) => ({
    id: 10, status: 'CONSULTING', assignedUserId, assignedAt, responseDueAt: null, firstResponseAt: null });
  const later = (d: Date, ms: number) => new Date(d.getTime() + ms);

  it('counts one session when assigned_at and its event differ by 30 ms, in either direction', () => {
    const t = at('07T08:00:00');
    for (const gap of [30, -30]) {
      expect(care({
        leads: [lead(later(t, gap))],
        assignments: [{ id: 1, leadId: 10, type: 'LEAD_ASSIGNED', note: '1 (A)', createdAt: t }],
        careEvents: [{ id: 2, leadId: 10, type: 'CONTACTED', note: null, createdAt: at('07T08:30:00') }],
      })).toMatchObject({ assignmentSessions: 1, contactedSessions: 1, unreachedSessions: 0, meanContactMinutes: 30 });
    }
  });

  it('an unreadable assignment note next to assigned_at is that same session, not an extra unknown one', () => {
    const t = at('07T08:00:00');
    expect(care({
      leads: [lead(later(t, 30))],
      assignments: [{ id: 1, leadId: 10, type: 'LEAD_ASSIGNED', note: 'không rõ', createdAt: t }],
    })).toMatchObject({ assignmentSessions: 1, unknownSessions: 0, unreachedSessions: 1 });
  });

  it('reopening starts a session for the same owner, and only one when the owner changes at the same time', () => {
    const first = { id: 1, leadId: 10, type: 'LEAD_ASSIGNED', note: '1 (A)', createdAt: at('03T08:00:00') };
    const t = at('07T08:00:00');
    expect(care({
      leads: [lead(at('08T08:00:00'))],
      assignments: [first, { id: 2, leadId: 10, type: 'LEAD_REOPENED', note: null, createdAt: t }],
      careEvents: [{ id: 5, leadId: 10, type: 'CONTACTED', note: null, createdAt: at('07T09:00:00') }],
    })).toMatchObject({ assignmentSessions: 3, contactedSessions: 1 });
    expect(care({
      leads: [lead(later(t, 30), 2)],
      assignments: [first, { id: 2, leadId: 10, type: 'LEAD_REASSIGNED', note: '1 -> 2 (B)', createdAt: t },
        { id: 3, leadId: 10, type: 'LEAD_REOPENED', note: null, createdAt: t }],
    }).assignmentSessions).toBe(2);
  });

  it('an attended viewing counts as contact when old data has no CONTACTED event', () => {
    expect(care({
      leads: [lead(at('07T08:00:00'))],
      viewings: [{ id: 1, leadId: 10, propertyId: 1, status: 'ATTENDED', viewingTime: at('07T10:00:00') }],
    })).toMatchObject({ assignmentSessions: 1, contactedSessions: 1, unreachedSessions: 0 });
  });
});
