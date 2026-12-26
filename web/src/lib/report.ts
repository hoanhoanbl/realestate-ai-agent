import type { ReportDetail } from "@/lib/api";
import { shortDate } from "@/lib/calendar";

// Kiểu và nhãn của báo cáo tuần (luồng 4 lưu vào weekly_reports). Quy tắc: docs/nghiep-vu/04-sales-analytics.md

export interface CareMetricsData {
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

export interface ReportBreakdownData {
  version: 1;
  asOf: string;
  sales: {
    userId: number | null;
    name: string;
    role: string | null;
    assignedLeads: number;
    activeLeads: number;
    respondedOnTime: number;
    overdueUnanswered: number;
    viewedLeads: number;
    depositLeads: number;
    signedLeads: number;
  }[];
  properties: {
    propertyId: number;
    name: string;
    status: string;
    scheduledViewings: number;
    uniqueVisitors: number;
    attendedViewings: number;
    attendedCustomers: number;
    cancelledViewings: number;
    noShowViewings: number;
    feedbackCount: number;
    averageRating: number | null;
    interestedCustomers: number;
    depositContracts: number;
    signedContracts: number;
    reasons: Record<string, number>;
  }[];
  careMetrics?: CareMetricsData;
  dataQuality: { unmappedFeedbacks: number; unparsedAssignments: number };
}

interface CohortStep {
  count: number;
  rate: number | null;
}
export interface ReportMetrics {
  cur: Record<string, unknown>;
  prev: Record<string, unknown>;
  delta: Record<string, number>;
  funnel?: Record<string, number | null>;
  cohort?: {
    status: "READY" | "NO_DATA" | "INCOMPLETE_WINDOW";
    cohortSize: number;
    matureLeads: number;
    statusLabel: string;
    // Kỳ của nhóm khách ("07/12 - 13/12/2026"): tuần trước kỳ báo cáo. Báo cáo cũ không có
    period?: string;
    approved: CohortStep;
    viewed: CohortStep;
    contractCreated: CohortStep;
    signed: CohortStep;
    depositConfirmed: CohortStep;
  };
  period: string;
  sources?: Record<string, { current: number; previous: number; delta: number; rate: number | null }>;
  breakdowns?: ReportBreakdownData;
}
export interface ReportAnalysis {
  headline: string;
  insights: string[];
  recommendations: string[];
  aiUsed: boolean;
}

export const metricsOf = (d: ReportDetail) => d.metrics as unknown as ReportMetrics;
export const analysisOf = (d: ReportDetail) => d.analysis as unknown as ReportAnalysis;
export const num = (v: unknown) => Number(v ?? 0);

// bad: tăng là xấu (đổi màu phần chênh)
export const METRIC_ROWS: { key: string; label: string; bad?: boolean; optional?: boolean }[] = [
  { key: "new_leads", label: "Khách mới" },
  { key: "confirmed", label: "Đã chốt lịch" },
  { key: "viewed", label: "Đã xem nhà" },
  { key: "no_show", label: "Khách không đến", bad: true },
  { key: "deposits", label: "Lập hợp đồng cọc" },
  { key: "signed", label: "Hợp đồng đã ký" },
  { key: "deposits_confirmed", label: "Xác nhận thu cọc", optional: true },
  { key: "contracts_cancelled", label: "Hợp đồng huỷ sau ký", bad: true, optional: true },
  { key: "contracts_refunded", label: "Trong đó có hoàn tiền", bad: true, optional: true },
  { key: "lost", label: "Không mua", bad: true },
  { key: "expired", label: "Quá hạn không xử lý", bad: true, optional: true },
];

export const REASON_LABELS: Record<string, string> = {
  PRICE: "Giá, ngân sách",
  LOCATION: "Vị trí",
  SPACE: "Diện tích, phòng",
  CONDITION: "Tình trạng nhà",
  LEGAL: "Pháp lý",
  OTHER: "Khác",
};

// "14/12 đến 20/12/2026"
export const periodLabel = (r: { periodStart: string; periodEnd: string }) => `${shortDate(r.periodStart.slice(0, 10))} đến ${shortDate(r.periodEnd.slice(0, 10))}/${r.periodEnd.slice(0, 4)}`;
