import {
  eventLabel,
  FEEDBACK_WORK_OUTCOMES,
  formatDateTime,
  sourceLabel,
  type LeadEvent,
  type LeadStatus,
} from "@/lib/api";
import type { IconName } from "@/components/ui";

// Biến lead_events thành câu đọc được cho người dùng: bỏ mã kỹ thuật (viewing=..;time=.., receipt, mã băm)

export type TimelineGroup = "CUSTOMER" | "STAFF" | "AUTO";
export type TimelineTone = "blue" | "green" | "amber" | "violet" | "rose" | "slate";

export interface TimelineItem {
  id: number;
  at: string;
  group: TimelineGroup;
  icon: IconName;
  tone: TimelineTone;
  title: string;
  detail: string;
}

const CUSTOMER = new Set([
  "LEAD_CREATED",
  "LEAD_REOPENED",
  "CARE_EMAIL_CONSENT_GRANTED",
  "CARE_EMAIL_CONSENT_REVOKED",
  "FEEDBACK_RECEIVED",
  "CONTRACT_SIGNED",
  "CUSTOMER_RESCHEDULE_REQUESTED",
]);

const STAFF = new Set([
  "APPROVED",
  "RESCHEDULE_REQUESTED",
  "VIEWING_RESCHEDULED",
  "NOTE_ADDED",
  "CONTACTED",
  "CONTACT_ATTEMPTED",
  "LEAD_REASSIGNED",
  "LEAD_UPDATED",
  "CONTRACT_CREATED",
  "CONTRACT_PRICE_AGREED",
  "CONTRACT_SENT",
  "CONTRACT_REDRAFT_REQUESTED",
  "CONTRACT_REJECTED",
  "DEPOSIT_RECEIVED",
  "PROPERTY_SOLD",
  "FEEDBACK_WORK_UPDATED",
  "FEEDBACK_ALERT_RESOLVED",
  "LADDER_APPROVED",
  "LADDER_SKIPPED",
  "RESCHEDULE_TASK_RESOLVED",
  "VIEWING_NO_SHOW",
  "VIEWING_CANCELLED",
]);

const LOOK: Record<string, [IconName, TimelineTone]> = {
  LEAD_CREATED: ["users", "blue"],
  LEAD_ASSIGNED: ["users", "slate"],
  LEAD_REASSIGNED: ["users", "slate"],
  LEAD_REOPENED: ["history", "blue"],
  LEAD_UPDATED: ["pencil", "slate"],
  AI_SCORED: ["sparkles", "violet"],
  APPROVED: ["calendar", "green"],
  VIEWING_RESCHEDULED: ["clock", "amber"],
  VIEWING_CONFIRMATION_SENT: ["mail", "slate"],
  VIEWING_CONFIRMATION_FAILED: ["alert", "rose"],
  CONTACTED: ["phone", "green"],
  CONTACT_ATTEMPTED: ["phone", "amber"],
  NOTE_ADDED: ["chat", "amber"],
  FEEDBACK_ASKED: ["mail", "slate"],
  FEEDBACK_RECEIVED: ["star", "amber"],
  FEEDBACK_ANALYZED: ["sparkles", "violet"],
  CONTRACT_CREATED: ["contract", "blue"],
  CONTRACT_SENT: ["arrowRight", "blue"],
  CONTRACT_SIGNED: ["sign", "green"],
  CONTRACT_REJECTED: ["close", "rose"],
  CONTRACT_EXPIRED: ["clock", "rose"],
  CONTRACT_ARCHIVED: ["shield", "slate"],
  PROPERTY_RESERVED: ["shield", "amber"],
  PROPERTY_SOLD: ["home", "green"],
  PROPERTY_REOPENED: ["home", "blue"],
  CONTRACT_CANCELLED: ["clock", "rose"],
  DEPOSIT_RECEIVED: ["check", "green"],
  VIEWING_NO_SHOW: ["alert", "rose"],
  VIEWING_CANCELLED: ["close", "rose"],
  RESPONSE_OVERDUE: ["alert", "rose"],
  FOLLOWUP_FAILED: ["alert", "rose"],
  CARE_EMAIL_CONSENT_GRANTED: ["check", "slate"],
};

const STATUS_WORDS: Record<LeadStatus, string> = {
  CONSULTING: "Đang tư vấn",
  NEW: "Chờ duyệt",
  CONFIRMED: "Đã chốt lịch",
  VIEWED: "Đã xem nhà",
  DEPOSIT: "Làm hợp đồng",
  SIGNED: "Đã ký cọc",
  LOST: "Không mua",
};

const INTEREST_WORDS: Record<string, string> = {
  DEPOSIT: "muốn đặt cọc",
  OTHER: "muốn xem căn khác",
  NONE: "không còn nhu cầu",
};

const statusWord = (s: string) => STATUS_WORDS[s as LeadStatus] ?? s;

function cleanNote(type: string, note: string): string {
  let text = note;
  // Ghi chú người dùng tự gõ thì giữ nguyên
  if (type === "NOTE_ADDED") return text;

  const viewing = /^viewing=\d+;time=([^\s)]+)$/.exec(text);
  if (viewing) return `Giờ xem ${formatDateTime(viewing[1])}`;
  // Lý do lỗi là câu tiếng Anh của máy chủ thư: người dùng chỉ cần biết phải gọi khách
  const unsent = /^viewing=\d+;time=([^;\s]+);reason=/.exec(text);
  if (unsent) return `Giờ xem ${formatDateTime(unsent[1])}. Cần gọi điện báo khách.`;
  if (/^L\d+ /.test(text)) return "";

  text = text
    .replace(/\s*\(viewing=\d+;time=[^)]*\)/g, "")
    .replace(/\s*\[receipt=[^\]]*\]/g, "")
    .replace(/,?\s*SHA-256 [0-9a-f]{16,}/gi, "");

  if (type === "LEAD_ASSIGNED" || type === "LEAD_REASSIGNED") return text.replace(/\b\d+ \(([^)]*)\)/g, "$1");
  if (type === "LEAD_CREATED") return text.replace(/Nguồn: (\S+)/, (_, s: string) => `Nguồn: ${sourceLabel(s)}`);
  if (type === "CARE_EMAIL_CONSENT_GRANTED") return "Đồng ý nhận email chăm sóc";
  if (type === "STATUS_CHANGED") {
    return text.replace(/^([A-Z_]+) -> ([A-Z_]+)/, (_, a: string, b: string) => `${statusWord(a)} → ${statusWord(b)}`);
  }
  if (type === "FEEDBACK_RECEIVED") {
    return text.replace(/\b(DEPOSIT|OTHER|NONE)\b/, (m) => INTEREST_WORDS[m]);
  }
  if (type === "FEEDBACK_ANALYZED") return text.replace(/^(POSITIVE|NEUTRAL|NEGATIVE):\s*/, "");
  if (type === "FEEDBACK_WORK_CREATED") return text.split(",")[0];
  if (type === "FEEDBACK_WORK_UPDATED") {
    return text.replace(/\b(CONTACTED|NEXT_VIEWING|NEEDS_TIME|UNREACHABLE|NOT_BUYING|CLOSED)\b/, (m) => FEEDBACK_WORK_OUTCOMES[m] ?? m);
  }
  if (type === "VIEWING_RESCHEDULED") return text.replace(/(\d{2}:\d{2}):00/g, "$1").replace(" -> ", " → ");
  return text.replace(/ -> /g, " → ");
}

export function toTimeline(events: LeadEvent[]): TimelineItem[] {
  return [...events]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id)
    .map((ev) => {
      const byName = /bởi ([^)]+)\)/.test(ev.note ?? "");
      const group: TimelineGroup = CUSTOMER.has(ev.type) && !(ev.type === "LEAD_REOPENED" && ev.actorUserId) ? "CUSTOMER" : STAFF.has(ev.type) || ev.actorUserId || byName ? "STAFF" : "AUTO";
      const [icon, tone] = LOOK[ev.type] ?? ["clock", "slate"];
      return { id: ev.id, at: ev.createdAt, group, icon, tone, title: eventLabel(ev.type), detail: cleanNote(ev.type, ev.note ?? "") };
    });
}

// Thời điểm đạt từng nấc: đặt lịch, chốt lịch, xem nhà, làm hợp đồng, ký cọc
export function stepTimes(events: LeadEvent[], createdAt: string): (string | null)[] {
  const first = (match: (e: LeadEvent) => boolean) => {
    const found = events.filter(match).map((e) => e.createdAt);
    return found.length ? found.sort()[0] : null;
  };
  const into = (status: string) => (e: LeadEvent) => e.type === "STATUS_CHANGED" && (e.note ?? "").includes(`-> ${status}`);
  return [
    createdAt,
    first((e) => e.type === "APPROVED" || into("CONFIRMED")(e)),
    first(into("VIEWED")),
    first((e) => e.type === "CONTRACT_CREATED"),
    first((e) => e.type === "CONTRACT_SIGNED"),
  ];
}
