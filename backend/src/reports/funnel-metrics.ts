// Pure L4 funnel & contract milestone aggregation (harden-core-n8n-workflows 6.1 & 6.2).
// Tách số lượng xử lý trong kỳ khỏi tỷ lệ chuyển đổi cùng nhóm khách theo cửa sổ 7 ngày.
export const COHORT_WINDOW_DAYS = 7;
const DAY_MS = 86_400_000;

export interface FunnelLeadRow {
  id: number;
  createdAt: Date;
}

export interface FunnelEventRow {
  leadId: number;
  type: string;
  note: string | null;
  createdAt: Date;
}

export interface FunnelViewingRow {
  id: number;
  leadId: number;
  status: string;
  viewingTime: Date | null;
}

export interface FunnelContractRow {
  id: number;
  leadId: number;
  status: string;
  depositAmount: number;
  createdAt: Date;
  signedAt: Date | null;
  depositReceivedAt: Date | null;
}

export interface FunnelMetricsInput {
  leads: FunnelLeadRow[];
  events: FunnelEventRow[];
  viewings: FunnelViewingRow[];
  contracts: FunnelContractRow[];
}

export type CohortStatus = 'READY' | 'NO_DATA' | 'INCOMPLETE_WINDOW';

export interface CohortStepMetric {
  count: number;
  rate: number | null;
}

export interface FunnelMetricsResult {
  version: 2;
  periodStart: string;
  periodEnd: string;
  asOf: string;
  windowDays: number;
  activity: {
    newLeads: number;
    approvedLeads: number;
    viewedLeads: number;
    contractsCreated: number;
    contractsCreatedLeads: number;
    contractsSigned: number;
    contractsSignedLeads: number;
    signedDepositAmount: number;
    signedDepositLabel: string;
    depositsConfirmed: number;
    depositsConfirmedLeads: number;
    confirmedDepositAmount: number;
    confirmedDepositLabel: string;
  };
  cohort: {
    status: CohortStatus;
    cohortSize: number;
    matureLeads: number;
    observationEndsAt: string;
    statusLabel: string;
    approved: CohortStepMetric;
    viewed: CohortStepMetric;
    contractCreated: CohortStepMetric;
    signed: CohortStepMetric;
    depositConfirmed: CohortStepMetric;
  };
}

function round1(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function buildFunnelMetrics(
  input: FunnelMetricsInput,
  from: Date,
  to: Date,
  asOf: Date,
): FunnelMetricsResult {
  const inPeriod = (d: Date | null | undefined) =>
    d !== null && d !== undefined && d >= from && d < to && d <= asOf;

  // 1. Nhóm khách tạo mới trong kỳ (cohort denominator)
  const cohortLeads = new Map<number, Date>();
  for (const l of input.leads) {
    if (inPeriod(l.createdAt)) {
      const existing = cohortLeads.get(l.id);
      if (!existing || l.createdAt < existing) cohortLeads.set(l.id, l.createdAt);
    }
  }

  // 2. Chỉ tiêu xử lý trong kỳ (distinct theo leadId / contractId)
  const approvedInPeriod = new Set<number>();
  const viewedInPeriod = new Set<number>();
  const contractsCreatedIds = new Set<number>();
  const contractsCreatedLeads = new Set<number>();
  const contractsSignedIds = new Set<number>();
  const contractsSignedLeads = new Set<number>();
  const depositsConfirmedIds = new Set<number>();
  const depositsConfirmedLeads = new Set<number>();
  let signedDepositAmount = 0;
  let confirmedDepositAmount = 0;

  // Lưu mốc đạt sớm nhất hợp lệ của mỗi lead cho cửa sổ 7 ngày (trong [createdAt, createdAt + 7 ngày])
  const windowMs = COHORT_WINDOW_DAYS * DAY_MS;
  const cohortApproved = new Set<number>();
  const cohortViewed = new Set<number>();
  const cohortContractCreated = new Set<number>();
  const cohortSigned = new Set<number>();
  const cohortDepositConfirmed = new Set<number>();

  const checkCohort = (leadId: number, at: Date | null | undefined, target: Set<number>) => {
    if (!at || at > asOf) return;
    const createdAt = cohortLeads.get(leadId);
    if (!createdAt) return;
    const delta = at.getTime() - createdAt.getTime();
    if (delta >= 0 && delta <= windowMs) target.add(leadId);
  };

  for (const e of input.events) {
    if (e.createdAt > asOf) continue;
    if (e.type === 'APPROVED') {
      if (inPeriod(e.createdAt)) approvedInPeriod.add(e.leadId);
      checkCohort(e.leadId, e.createdAt, cohortApproved);
    }
    if (e.type === 'STATUS_CHANGED' && (e.note ?? '').includes('-> VIEWED')) {
      if (inPeriod(e.createdAt)) viewedInPeriod.add(e.leadId);
      checkCohort(e.leadId, e.createdAt, cohortViewed);
    }
  }

  for (const v of input.viewings) {
    if (v.status === 'ATTENDED' && v.viewingTime && v.viewingTime <= asOf) {
      if (inPeriod(v.viewingTime)) viewedInPeriod.add(v.leadId);
      checkCohort(v.leadId, v.viewingTime, cohortViewed);
    }
  }

  for (const c of input.contracts) {
    const amount = Number(c.depositAmount) || 0;
    if (inPeriod(c.createdAt)) {
      contractsCreatedIds.add(c.id);
      contractsCreatedLeads.add(c.leadId);
    }
    checkCohort(c.leadId, c.createdAt, cohortContractCreated);

    if (c.status === 'SIGNED' && c.signedAt && c.signedAt <= asOf) {
      if (inPeriod(c.signedAt)) {
        if (!contractsSignedIds.has(c.id)) {
          contractsSignedIds.add(c.id);
          signedDepositAmount += amount;
        }
        contractsSignedLeads.add(c.leadId);
      }
      checkCohort(c.leadId, c.signedAt, cohortSigned);
    }

    // Thực thu cọc chỉ tính khi có mốc xác nhận thu deposit_received_at!
    if (c.depositReceivedAt && c.depositReceivedAt <= asOf) {
      if (inPeriod(c.depositReceivedAt)) {
        if (!depositsConfirmedIds.has(c.id)) {
          depositsConfirmedIds.add(c.id);
          confirmedDepositAmount += amount;
        }
        depositsConfirmedLeads.add(c.leadId);
      }
      checkCohort(c.leadId, c.depositReceivedAt, cohortDepositConfirmed);
    }
  }

  const cohortSize = cohortLeads.size;
  const observationEndsAt = new Date(to.getTime() + windowMs);
  let matureLeads = 0;
  for (const createdAt of cohortLeads.values()) {
    if (createdAt.getTime() + windowMs <= asOf.getTime()) matureLeads++;
  }

  let status: CohortStatus;
  let statusLabel: string;
  if (cohortSize === 0) {
    status = 'NO_DATA';
    statusLabel = 'Chưa có khách mới trong kỳ để tính tỷ lệ cùng nhóm';
  } else if (asOf.getTime() < observationEndsAt.getTime()) {
    status = 'INCOMPLETE_WINDOW';
    statusLabel = `Chưa đủ ${COHORT_WINDOW_DAYS} ngày quan sát cho toàn bộ nhóm khách (${matureLeads}/${cohortSize} khách đủ hạn)`;
  } else {
    status = 'READY';
    statusLabel = `Đủ ${COHORT_WINDOW_DAYS} ngày quan sát cho toàn bộ ${cohortSize} khách mới trong kỳ`;
  }

  const makeStep = (set: Set<number>): CohortStepMetric => ({
    count: set.size,
    rate: status === 'READY' ? round1(set.size, cohortSize) : null,
  });

  return {
    version: 2,
    periodStart: from.toISOString(),
    periodEnd: to.toISOString(),
    asOf: asOf.toISOString(),
    windowDays: COHORT_WINDOW_DAYS,
    activity: {
      newLeads: cohortSize,
      approvedLeads: approvedInPeriod.size,
      viewedLeads: viewedInPeriod.size,
      contractsCreated: contractsCreatedIds.size,
      contractsCreatedLeads: contractsCreatedLeads.size,
      contractsSigned: contractsSignedIds.size,
      contractsSignedLeads: contractsSignedLeads.size,
      signedDepositAmount,
      signedDepositLabel: 'Tiền cọc theo hợp đồng đã ký (chứng từ ký)',
      depositsConfirmed: depositsConfirmedIds.size,
      depositsConfirmedLeads: depositsConfirmedLeads.size,
      confirmedDepositAmount,
      confirmedDepositLabel: 'Tiền cọc ghi nhận thực thu trong hệ thống',
    },
    cohort: {
      status,
      cohortSize,
      matureLeads,
      observationEndsAt: observationEndsAt.toISOString(),
      statusLabel,
      approved: makeStep(cohortApproved),
      viewed: makeStep(cohortViewed),
      contractCreated: makeStep(cohortContractCreated),
      signed: makeStep(cohortSigned),
      depositConfirmed: makeStep(cohortDepositConfirmed),
    },
  };
}
