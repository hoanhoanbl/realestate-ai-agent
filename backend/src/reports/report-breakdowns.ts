// Pure aggregation used by L4. No AI, no writes, no customer text in the output.
export interface ReportLead {
  id: number;
  status: string;
  assignedUserId: number | null;
  assignedAt: Date | null;
  responseDueAt: Date | null;
  firstResponseAt: Date | null;
}
export interface AssignmentEvent {
  id: number;
  leadId: number;
  type: string;
  note: string | null;
  createdAt: Date;
}
export interface ReportViewing {
  id: number;
  leadId: number;
  propertyId: number;
  viewingTime: Date | null;
  status: string;
}
export interface ReportFeedback {
  id: number;
  leadId: number;
  viewingId: number | null;
  submittedAt: Date;
  rating: number | null;
  interest: string | null;
  comment: string | null;
}
export interface ReportContract {
  id: number;
  leadId: number;
  propertyId: number;
  createdAt: Date;
  signedAt: Date | null;
}
export interface CareEvent {
  id: number;
  leadId: number;
  type: string;
  note: string | null;
  createdAt: Date;
}
export interface LadderDay7Task {
  leadId: number;
  taskKey: string;
  completedAt: Date;
}
export interface ReportUser {
  id: number;
  name: string;
  role: string;
}
export interface ReportProperty {
  id: number;
  name: string;
  status: string;
}
export interface BreakdownInput {
  leads: ReportLead[];
  assignments: AssignmentEvent[];
  viewings: ReportViewing[];
  feedbacks: ReportFeedback[];
  contracts: ReportContract[];
  users: ReportUser[];
  properties: ReportProperty[];
  careEvents?: CareEvent[];
  ladderDay7Tasks?: LadderDay7Task[];
}
export interface CareMetrics {
  version: 1;
  assignmentSessions: number;
  contactedSessions: number;
  unreachedSessions: number;
  unknownSessions: number;
  meanContactMinutes: number | null;
  unreachedAfterDay7: number;
  staleClosedLeads: number;
  lostByReason: Record<string, number>;
}
const OPEN = new Set(['CONSULTING', 'NEW', 'CONFIRMED', 'VIEWED', 'DEPOSIT']);
const KNOWN_LOST_REASONS = new Set([
  'NO_SHOW',
  'NOT_INTERESTED',
  'CUSTOMER_CANCELLED',
  'EXPIRED',
  'OTHER',
  'STALE',
  'PRICE_TOO_HIGH',
  'CHOSE_OTHER_PROPERTY',
  'BOUGHT_ELSEWHERE',
  'UNREACHABLE',
  'NO_LONGER_NEEDED',
]);
const LOST_NOTE_PATTERN = /-> LOST:\s*([A-Z_]+)/;
// Vietnamese letters do not follow JavaScript's ASCII word-boundary rules.
const wholeTerm = (terms: string) =>
  new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}])(?:${terms})(?![\p{L}\p{M}\p{N}])`, 'u');
const REASONS: Record<string, RegExp> = {
  PRICE: wholeTerm('giá|gia cao|đắt|dat qua|ngân sách|ngan sach|chi phí|chi phi'),
  LOCATION: wholeTerm('vị trí|vi tri|khu vực|khu vuc|xa|đường|duong|di chuyển|di chuyen'),
  SPACE: wholeTerm('diện tích|dien tich|chật|chat|phòng|phong|nhỏ|nho'),
  CONDITION:
    wholeTerm('xuống cấp|xuong cap|ẩm|am moc|hư|hu hong|sửa chữa|sua chua|tình trạng|tinh trang'),
  LEGAL: wholeTerm('pháp lý|phap ly|sổ đỏ|so do|sổ hồng|so hong|giấy tờ|giay to'),
};
interface Session {
  at: Date;
  id: number | null;
}
// leads.assigned_at ghi theo đồng hồ của backend, sự kiện giao khách theo đồng hồ của DB: cùng một lần giao
// lệch nhau vài mili giây. Hai mốc cùng người cách nhau dưới 5 giây là một phiên.
const SAME_SESSION_MS = 5000;

function assignmentSessions(input: BreakdownInput) {
  const history = new Map<number, Session[]>();
  let unparsedAssignments = 0;
  const events = [...input.assignments].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id,
  );
  for (const e of events) {
    const rows = history.get(e.leadId) ?? [];
    const last = rows.at(-1);
    let id: number | null;
    if (e.type === 'LEAD_REOPENED') {
      // Mở lại khách mà không đổi sale: người đang giữ bắt đầu phiên mới
      id = last?.id ?? null;
    } else {
      // Compatibility with FE-33's immutable assignment notes. Never parse arbitrary customer notes.
      const pattern =
        e.type === 'LEAD_REASSIGNED'
          ? /^(?:\d+|chưa có) -> (\d+) \(/
          : /^(?:(?:\d+|chưa có) -> )?(\d+) \(/;
      const match = pattern.exec(e.note ?? '');
      id =
        match && Number.isSafeInteger(Number(match[1]))
          ? Number(match[1])
          : null;
      if (id === null) unparsedAssignments++;
    }
    const repeated =
      last?.id === id && +e.createdAt - +last.at <= SAME_SESSION_MS;
    if (!repeated) rows.push({ at: e.createdAt, id });
    history.set(e.leadId, rows);
  }
  for (const l of input.leads) {
    if (!l.assignedAt) continue;
    const rows = history.get(l.id) ?? [];
    const near = rows.filter(
      (r) => Math.abs(+r.at - +l.assignedAt!) <= SAME_SESSION_MS,
    );
    if (!near.some((r) => r.id === l.assignedUserId)) {
      // assigned_at biết chắc người đang giữ: điền cho sự kiện không đọc được, không thì là phiên chưa có sự kiện
      const unknown = near.find((r) => r.id === null);
      if (unknown) unknown.id = l.assignedUserId;
      else rows.push({ at: l.assignedAt, id: l.assignedUserId });
    }
    rows.sort((a, b) => +a.at - +b.at);
    history.set(l.id, rows);
  }
  return { history, unparsedAssignments };
}

export function buildReportBreakdowns(
  input: BreakdownInput,
  from: Date,
  to: Date,
  asOf: Date,
) {
  const inPeriod = (date: Date | null) =>
    date !== null && date >= from && date < to && date <= asOf;
  const users = new Map(input.users.map((u) => [u.id, u]));
  const leads = new Map(input.leads.map((l) => [l.id, l]));
  const { history, unparsedAssignments } = assignmentSessions(input);
  const ownerAt = (leadId: number, date: Date) => {
    const rows = history.get(leadId) ?? [];
    let id: number | null = null;
    for (const row of rows) {
      if (row.at > date) break;
      id = row.id;
    }
    return id !== null && users.has(id) ? id : null;
  };
  const sales = new Map<
    number | null,
    {
      userId: number | null;
      name: string;
      role: string | null;
      assignedLeads: Set<number>;
      activeLeads: number;
      respondedOnTime: number;
      overdueUnanswered: number;
      viewedLeads: Set<number>;
      depositLeads: Set<number>;
      signedLeads: Set<number>;
    }
  >();
  const sale = (id: number | null) => {
    const user = id !== null ? users.get(id) : undefined;
    const key = user?.id ?? null;
    if (!sales.has(key))
      sales.set(key, {
        userId: key,
        name: user?.name ?? 'Chưa xác định người phụ trách',
        role: user?.role ?? null,
        assignedLeads: new Set(),
        activeLeads: 0,
        respondedOnTime: 0,
        overdueUnanswered: 0,
        viewedLeads: new Set(),
        depositLeads: new Set(),
        signedLeads: new Set(),
      });
    return sales.get(key)!;
  };
  for (const u of input.users) if (u.role === 'SALE') sale(u.id);
  for (const [leadId, rows] of history)
    for (const row of rows)
      if (inPeriod(row.at)) sale(row.id).assignedLeads.add(leadId);
  for (const l of input.leads) {
    const row = sale(l.assignedUserId);
    if (OPEN.has(l.status)) {
      row.activeLeads++;
      if (!l.firstResponseAt && l.responseDueAt && l.responseDueAt <= asOf)
        row.overdueUnanswered++;
    }
    // first_response_at is only retained for the CURRENT assignment. Never infer lost history.
    if (
      inPeriod(l.assignedAt) &&
      l.firstResponseAt &&
      l.firstResponseAt >= l.assignedAt! &&
      l.firstResponseAt <= asOf &&
      l.responseDueAt &&
      l.firstResponseAt <= l.responseDueAt
    )
      row.respondedOnTime++;
  }
  const properties = new Map(
    input.properties.map((p) => [
      p.id,
      {
        propertyId: p.id,
        name: p.name,
        status: p.status,
        scheduledViewings: 0,
        uniqueVisitors: new Set<number>(),
        attendedViewings: 0,
        attendedCustomers: new Set<number>(),
        cancelledViewings: 0,
        noShowViewings: 0,
        feedbackCount: 0,
        ratingTotal: 0,
        ratingCount: 0,
        interestedCustomers: new Set<number>(),
        depositContracts: new Set<number>(),
        signedContracts: new Set<number>(),
        reasons: {} as Record<string, number>,
      },
    ]),
  );
  const viewings = new Map(input.viewings.map((v) => [v.id, v]));
  for (const v of input.viewings)
    if (inPeriod(v.viewingTime)) {
      const p = properties.get(v.propertyId);
      if (p) {
        p.scheduledViewings++;
        p.uniqueVisitors.add(v.leadId);
        if (v.status === 'CANCELLED') p.cancelledViewings++;
        if (v.status === 'NO_SHOW') p.noShowViewings++;
        if (v.status === 'ATTENDED') {
          p.attendedViewings++;
          p.attendedCustomers.add(v.leadId);
        }
      }
      if (v.status === 'ATTENDED')
        sale(ownerAt(v.leadId, v.viewingTime!)).viewedLeads.add(v.leadId);
    }
  let unmappedFeedbacks = 0;
  for (const f of input.feedbacks)
    if (inPeriod(f.submittedAt)) {
      const v = f.viewingId === null ? undefined : viewings.get(f.viewingId);
      const p =
        v && v.leadId === f.leadId ? properties.get(v.propertyId) : undefined;
      if (!p) {
        unmappedFeedbacks++;
        continue;
      }
      p.feedbackCount++;
      if (f.rating !== null && f.rating >= 1 && f.rating <= 5) {
        p.ratingTotal += f.rating;
        p.ratingCount++;
      }
      if (f.interest === 'DEPOSIT') p.interestedCustomers.add(f.leadId);
      // Count mention themes only for customers choosing another property/no interest.
      if (['OTHER', 'NONE'].includes(f.interest ?? '') && f.comment?.trim()) {
        const comment = f.comment.normalize('NFC').toLocaleLowerCase('vi').replace(/(?<![\p{L}\p{M}])đánh\s+giá(?![\p{L}\p{M}])/gu, ' ');
        const themes = Object.entries(REASONS)
          .filter(([, regex]) => regex.test(comment))
          .map(([key]) => key);
        for (const key of themes.length ? themes : ['OTHER'])
          p.reasons[key] = (p.reasons[key] ?? 0) + 1;
      }
    }
  for (const c of input.contracts) {
    if (inPeriod(c.createdAt)) {
      properties.get(c.propertyId)?.depositContracts.add(c.id);
      sale(ownerAt(c.leadId, c.createdAt)).depositLeads.add(c.leadId);
    }
    if (inPeriod(c.signedAt)) {
      properties.get(c.propertyId)?.signedContracts.add(c.id);
      sale(ownerAt(c.leadId, c.signedAt!)).signedLeads.add(c.leadId);
    }
  }
  const salesRows = [...sales.values()]
    .map((s) => ({
      ...s,
      assignedLeads: s.assignedLeads.size,
      viewedLeads: s.viewedLeads.size,
      depositLeads: s.depositLeads.size,
      signedLeads: s.signedLeads.size,
    }))
    .filter(
      (s) =>
        s.role === 'SALE' ||
        Object.entries(s).some(
          ([k, v]) =>
            !['userId', 'name', 'role'].includes(k) &&
            typeof v === 'number' &&
            v > 0,
        ),
    )
    .sort(
      (a, b) =>
        (a.role === 'SALE' ? 0 : 1) - (b.role === 'SALE' ? 0 : 1) ||
        a.name.localeCompare(b.name, 'vi'),
    );
  const propertyRows = [...properties.values()]
    .map((p) => {
      const { ratingTotal, ratingCount, ...rest } = p;
      return {
        ...rest,
        uniqueVisitors: p.uniqueVisitors.size,
        attendedCustomers: p.attendedCustomers.size,
        interestedCustomers: p.interestedCustomers.size,
        depositContracts: p.depositContracts.size,
        signedContracts: p.signedContracts.size,
        averageRating: ratingCount
          ? Math.round((ratingTotal / ratingCount) * 10) / 10
          : null,
      };
    })
    .sort(
      (a, b) =>
        b.scheduledViewings - a.scheduledViewings ||
        a.propertyId - b.propertyId,
    );
  const careMetrics = computeCareMetrics(input, from, to, asOf, history);
  return {
    version: 1,
    periodStart: from.toISOString(),
    periodEnd: to.toISOString(),
    asOf: asOf.toISOString(),
    responseScope: 'CURRENT_ASSIGNMENTS_IN_PERIOD' as const,
    sales: salesRows,
    properties: propertyRows,
    careMetrics,
    dataQuality: {
      unmappedFeedbacks,
      unparsedAssignments,
      leadCount: leads.size,
    },
  };
}

function computeCareMetrics(
  input: BreakdownInput,
  from: Date,
  to: Date,
  asOf: Date,
  assignmentHistory: Map<number, Session[]>,
): CareMetrics {
  const effectiveTo = asOf < to ? asOf : to;
  const inPeriod = (date: Date | null) =>
    date !== null && date >= from && date < to && date <= asOf;
  const careEvents = input.careEvents ?? [];
  const ladderDay7Tasks = input.ladderDay7Tasks ?? [];

  const contactedByLead = new Map<number, Date[]>();
  const staleClosedLeads = new Set<number>();
  const latestLostByLead = new Map<
    number,
    { at: Date; id: number; reason: string }
  >();

  for (const e of careEvents) {
    if (e.createdAt > asOf) continue;
    if (e.type === 'CONTACTED') {
      const list = contactedByLead.get(e.leadId) ?? [];
      list.push(e.createdAt);
      contactedByLead.set(e.leadId, list);
    } else if (e.type === 'LEAD_STALE_CLOSED' && inPeriod(e.createdAt)) {
      staleClosedLeads.add(e.leadId);
    } else if (
      e.type === 'STATUS_CHANGED' &&
      inPeriod(e.createdAt) &&
      e.note?.includes('-> LOST')
    ) {
      const match = LOST_NOTE_PATTERN.exec(e.note);
      const raw = match?.[1];
      const reason = raw && KNOWN_LOST_REASONS.has(raw) ? raw : 'UNKNOWN';
      const prev = latestLostByLead.get(e.leadId);
      if (
        !prev ||
        e.createdAt.getTime() > prev.at.getTime() ||
        (e.createdAt.getTime() === prev.at.getTime() && e.id > prev.id)
      ) {
        latestLostByLead.set(e.leadId, { at: e.createdAt, id: e.id, reason });
      }
    }
  }
  for (const list of contactedByLead.values())
    list.sort((a, b) => a.getTime() - b.getTime());

  let assignmentSessions = 0;
  let contactedSessions = 0;
  let unreachedSessions = 0;
  let unknownSessions = 0;
  let totalMinutes = 0;

  // Dữ liệu cũ không có sự kiện CONTACTED đi kèm: buổi xem có đến tính là đã liên hệ được.
  // Khách đã có sự kiện CONTACTED thì chỉ tính sự kiện (điểm danh "Có đến" tự ghi CONTACTED).
  const attendedByLead = new Map<number, Date[]>();
  for (const v of input.viewings) {
    if (v.status !== 'ATTENDED' || !v.viewingTime || v.viewingTime > asOf) continue;
    attendedByLead.set(v.leadId, [...(attendedByLead.get(v.leadId) ?? []), v.viewingTime]);
  }
  const firstContact = (leadId: number, start: Date | null, end: Date) => {
    const inSession = (c: Date) => (start === null || c >= start) && c < end;
    return (contactedByLead.get(leadId) ?? attendedByLead.get(leadId))?.find(inSession);
  };

  for (const [leadId, rows] of assignmentHistory) {
    const sessions = rows.filter((row) => row.at <= asOf);
    for (let i = 0; i < sessions.length; i++) {
      const session = sessions[i];
      if (!inPeriod(session.at)) continue;
      assignmentSessions++;
      if (session.id === null) {
        unknownSessions++;
        continue;
      }
      const nextStart =
        i + 1 < sessions.length && sessions[i + 1].at < effectiveTo
          ? sessions[i + 1].at
          : effectiveTo;
      const contact = firstContact(leadId, session.at, nextStart);
      if (contact) {
        contactedSessions++;
        totalMinutes += (contact.getTime() - session.at.getTime()) / 60000;
      } else {
        unreachedSessions++;
      }
    }
  }

  const unreachedAfterDay7Leads = new Set<number>();
  for (const task of ladderDay7Tasks) {
    if (!inPeriod(task.completedAt)) continue;
    // Find the session start active when step 7 completed so a prior session's contact does not hide it.
    const rows = assignmentHistory.get(task.leadId) ?? [];
    let sessionStart: Date | null = null;
    let sessionEnd = effectiveTo;
    for (const row of rows) {
      if (row.at > task.completedAt) {
        if (row.at < sessionEnd) sessionEnd = row.at;
        break;
      }
      sessionStart = row.at;
    }
    if (!firstContact(task.leadId, sessionStart, sessionEnd))
      unreachedAfterDay7Leads.add(task.leadId);
  }

  const lostByReason: Record<string, number> = {};
  for (const { reason } of latestLostByLead.values()) {
    lostByReason[reason] = (lostByReason[reason] ?? 0) + 1;
  }

  return {
    version: 1,
    assignmentSessions,
    contactedSessions,
    unreachedSessions,
    unknownSessions,
    meanContactMinutes:
      contactedSessions > 0
        ? Math.round((totalMinutes / contactedSessions) * 10) / 10
        : null,
    unreachedAfterDay7: unreachedAfterDay7Leads.size,
    staleClosedLeads: staleClosedLeads.size,
    lostByReason,
  };
}

export type ReportBreakdowns = ReturnType<typeof buildReportBreakdowns>;
