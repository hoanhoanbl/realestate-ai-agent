// Tính mọi số liệu của trang Tổng quan từ các API đã có. Ô số, biểu đồ và danh sách cùng lấy từ đây nên không lệch nhau.
import {
  formatDateTime,
  formatVnd,
  PROPERTY_STATUS_LABELS,
  type ContractRow,
  type Funnel,
  type Lead,
  type OwnScheduleRow,
  type Property,
  type ScheduleRow,
  type Stats,
  type TaskRow,
  type Tasks,
} from "@/lib/api";
import type { IconName } from "@/components/ui";
import { contractCode } from "@/lib/contract";
import { formatTime, vnDayKey } from "@/lib/time";

const DAY_MS = 86400000;
export const TREND_DAYS = 14;
const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

export interface OverviewSource {
  funnel: Funnel;
  stats: Stats;
  leads: Lead[];
  schedule: ScheduleRow[];
  contracts: ContractRow[];
  signals: Tasks;
  properties: Property[];
}

export type TodoTone = "amber" | "blue" | "green" | "red" | "slate";

export interface Todo {
  key: string;
  tone: TodoTone;
  icon: IconName;
  title: string;
  detail: string;
  action: string;
  href: string;
}

export interface Overview {
  dateLabel: string;
  total: number;
  pending: number;
  today: { total: number; done: number };
  money: { total: number; contracts: number; trend: number[] };
  conversion: { rate: number; signed: number };
  trend: { label: string; leads: number; viewings: number }[];
  steps: { label: string; value: number }[];
  lost: number;
  noShow: number;
  levels: { label: string; value: number; color: string }[];
  todos: Todo[];
  week: { key: string; weekday: string; day: number; slots: { id: number; leadId: number; name: string; time: string; done: boolean }[] }[];
  top: { id: number; name: string; count: number; property: Property | null }[];
}

const byKey = <T,>(rows: T[], key: (row: T) => string): Map<string, number> => {
  const out = new Map<string, number>();
  for (const row of rows) out.set(key(row), (out.get(key(row)) ?? 0) + 1);
  return out;
};

// "2026-12-24" -> "24/12"
const shortDay = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`;

// Phễu cộng dồn: khách đã ký thì cũng đã xem nhà và đã chốt lịch. Khách "Không mua" được tính tới bước xa nhất đã qua,
// dựa vào buổi xem và hợp đồng của khách đó, nên tỉ lệ giữa hai bước không bị hụt.
function reachedSteps(leads: Lead[], schedule: OwnScheduleRow[], contracts: ContractRow[]): Overview["steps"] {
  const ids = (statuses: string[]) => leads.filter((l) => statuses.includes(l.status)).map((l) => l.id);
  const signed = new Set([...ids(["SIGNED"]), ...contracts.filter((c) => c.signedAt).map((c) => c.leadId)]);
  const contracted = new Set([...signed, ...ids(["DEPOSIT"]), ...contracts.map((c) => c.leadId)]);
  const viewed = new Set([...contracted, ...ids(["VIEWED"]), ...schedule.filter((v) => v.viewingStatus === "ATTENDED").map((v) => v.leadId)]);
  const booked = new Set([...viewed, ...ids(["CONFIRMED"]), ...schedule.filter((v) => v.viewingStatus === "NO_SHOW").map((v) => v.leadId)]);
  return [
    { label: "Khách", value: leads.length },
    { label: "Chốt lịch", value: booked.size },
    { label: "Đã xem nhà", value: viewed.size },
    { label: "Làm hợp đồng", value: contracted.size },
    { label: "Đã ký", value: signed.size },
  ];
}

const signalDetail = (r: TaskRow, extra?: string | null) =>
  [r.propertyName, r.viewingTime ? formatDateTime(r.viewingTime) : null, extra].filter(Boolean).join(", ");

// Việc cần làm, xếp theo mức gấp: khách đang chờ trả lời trước, việc nội bộ sau
function buildTodos({ funnel, leads, schedule, contracts, signals }: Omit<OverviewSource, "schedule"> & { schedule: OwnScheduleRow[] }): Todo[] {
  const nextViewing = new Map<number, OwnScheduleRow>();
  for (const v of schedule) if (v.viewingStatus === "NEW") nextViewing.set(v.leadId, v);
  const signal = (rows: TaskRow[], group: string, todo: Pick<Todo, "tone" | "icon" | "action">, reason: string, extra?: (r: TaskRow) => string | null | undefined): Todo[] =>
    rows.map((r) => ({
      key: `${group}-${r.leadId}`,
      title: r.leadName,
      detail: [reason, signalDetail(r, extra?.(r))].filter(Boolean).join(": "),
      href: `/admin/leads/${r.leadId}`,
      ...todo,
    }));

  const contractTodos = (rows: TaskRow[], group: string, reason: (r: TaskRow) => string): Todo[] =>
    rows.map((r) => ({
      key: `${group}-${r.contractId}`,
      tone: "red",
      icon: "contract",
      title: r.leadName,
      detail: [reason(r), r.propertyName].filter(Boolean).join(": "),
      action: "Xem hợp đồng",
      href: `/admin/hop-dong/${r.contractId}`,
    }));

  const pending: Todo[] = leads
    .filter((l) => l.status === "NEW")
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .map((l) => {
      const v = nextViewing.get(l.id);
      const score = l.level ? `${l.level}${l.score !== null ? ` ${l.score} điểm` : ""}` : "AI chưa chấm";
      return {
        key: `lead-${l.id}`,
        tone: "amber",
        icon: "clock",
        title: l.name,
        detail: v ? `${score}, ${v.propertyName}, ${formatDateTime(v.viewingTime)}` : `${score}, ngân sách ${formatVnd(l.budget)}`,
        action: "Xem và duyệt",
        href: `/admin/leads/${l.id}`,
      };
    });

  const failed: Todo[] = funnel.failedAutomation
    ? [
        {
          key: "failed",
          tone: "red",
          icon: "alert",
          title: `${funnel.failedAutomation} khách bị lỗi tự động hoá`,
          detail: "AI chưa chấm điểm hoặc thư tự động chưa gửi được",
          action: "Xem khách",
          href: "/admin/leads",
        },
      ]
    : [];

  return [
    ...pending,
    ...contracts
      .filter((c) => c.status === "PENDING_APPROVAL")
      .map((c): Todo => ({
        key: `contract-${c.id}`,
        tone: "blue",
        icon: "contract",
        title: `${contractCode(c.id)}, ${c.leadName}`,
        detail: `Hợp đồng chờ quản lý duyệt, cọc ${formatVnd(c.depositAmount)}`,
        action: "Xem hợp đồng",
        href: `/admin/hop-dong/${c.id}`,
      })),
    ...signal(signals.wantsDeposit, "deposit", { tone: "green", icon: "star", action: "Làm hợp đồng" }, "Muốn đặt cọc", (r) => (r.rating ? `${r.rating}/5 sao` : null)),
    ...signal(signals.customerRequests, "request", { tone: "amber", icon: "calendar", action: "Đổi giờ" }, "Khách xin đổi lịch", (r) => r.note),
    ...signal(signals.customerCancelled, "cancelled", { tone: "amber", icon: "calendar", action: "Gọi khách" }, "Khách vừa huỷ lịch"),
    ...contractTodos(signals.depositUnconfirmed, "unconfirmed", (r) => `Đã ký${r.signedAt ? ` ${formatDateTime(r.signedAt)}` : ""}, chưa xác nhận cọc`),
    ...contractTodos(signals.holdExpired, "hold", (r) => `Hết hạn giữ chỗ${r.holdUntil ? ` từ ${formatDateTime(r.holdUntil)}` : ""}`),
    ...signal(signals.pendingAttendance, "attendance", { tone: "blue", icon: "check", action: "Ghi nhận" }, "Buổi xem chờ xác nhận"),
    ...signal(signals.reservedBackups, "reserved", { tone: "amber", icon: "home", action: "Báo khách" }, "Còn lịch xem nhưng căn không còn mở bán", (r) =>
      r.propertyStatus ? PROPERTY_STATUS_LABELS[r.propertyStatus].toLowerCase() : null),
    ...signal(signals.notInterested, "none", { tone: "slate", icon: "chat", action: "Xem khách" }, "Báo không còn nhu cầu", (r) => r.comment),
    ...failed,
  ];
}

export function buildOverview(source: OverviewSource, now: Date): Overview {
  const { funnel, stats, leads, contracts, properties } = source;
  // Lịch trả cả giờ bận của sale khác; số liệu ở đây chỉ tính khách người xem được mở
  const schedule = source.schedule.filter((v): v is OwnScheduleRow => v.canOpen && v.viewingStatus !== "CANCELLED");
  const todayKey = vnDayKey(now);
  const todayRows = schedule.filter((v) => vnDayKey(v.viewingTime) === todayKey);

  const pastKeys = Array.from({ length: TREND_DAYS }, (_, i) => vnDayKey(new Date(now.getTime() - (TREND_DAYS - 1 - i) * DAY_MS)));
  const newLeads = byKey(leads, (l) => vnDayKey(l.createdAt));
  const viewings = byKey(schedule, (v) => vnDayKey(v.viewingTime));

  // Đếm theo ngày ký, kể cả hợp đồng sau đó bị huỷ, cho khớp báo cáo tuần
  const signedContracts = contracts.filter((c) => c.signedAt);
  const signedDay = (c: ContractRow) => vnDayKey(c.signedAt ?? c.createdAt);
  const sum = (rows: ContractRow[]) => rows.reduce((s, c) => s + Number(c.depositAmount), 0);

  const counts = new Map<number, { name: string; count: number }>();
  for (const v of schedule) {
    counts.set(v.propertyId, { name: v.propertyName, count: (counts.get(v.propertyId)?.count ?? 0) + 1 });
  }

  return {
    dateLabel: now.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }),
    total: funnel.total,
    pending: leads.filter((l) => l.status === "NEW").length,
    today: { total: todayRows.length, done: todayRows.filter((v) => v.viewingStatus !== "NEW").length },
    money: {
      total: sum(signedContracts),
      contracts: signedContracts.length,
      trend: pastKeys.map((k) => sum(signedContracts.filter((c) => signedDay(c) <= k))),
    },
    conversion: { rate: funnel.conversionRate, signed: funnel.signedLeads },
    trend: pastKeys.map((k) => ({ label: shortDay(k), leads: newLeads.get(k) ?? 0, viewings: viewings.get(k) ?? 0 })),
    steps: reachedSteps(leads, schedule, contracts),
    lost: funnel.byStatus.LOST,
    noShow: funnel.noShow ?? 0,
    levels: [
      { label: "HOT", value: stats.hot, color: "#ef4444" },
      { label: "WARM", value: stats.warm, color: "#f59e0b" },
      { label: "COLD", value: stats.cold, color: "#0ea5e9" },
      { label: "Chưa chấm", value: Math.max(0, stats.total - stats.hot - stats.warm - stats.cold), color: "#94a3b8" },
    ],
    todos: buildTodos({ ...source, schedule }),
    week: Array.from({ length: 7 }, (_, i) => {
      const key = vnDayKey(new Date(now.getTime() + i * DAY_MS));
      return {
        key,
        weekday: WEEKDAYS[new Date(`${key}T00:00:00Z`).getUTCDay()],
        day: Number(key.slice(8, 10)),
        slots: schedule
          .filter((v) => vnDayKey(v.viewingTime) === key)
          .sort((a, b) => a.viewingTime.localeCompare(b.viewingTime))
          .map((v) => ({ id: v.id, leadId: v.leadId, name: v.leadName, time: formatTime(v.viewingTime), done: v.viewingStatus !== "NEW" })),
      };
    }),
    top: [...counts.entries()]
      .sort((a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name, "vi"))
      .slice(0, 3)
      .map(([id, v]) => ({ id, ...v, property: properties.find((p) => p.id === id) ?? null })),
  };
}

// 550000000 -> 550 triệu; 2450000000 -> 2,45 tỷ
export function splitMoney(value: number): { value: number; decimals: number; unit: string } {
  if (value >= 1e9) return { value: value / 1e9, decimals: 2, unit: "tỷ" };
  if (value >= 1e6) return { value: value / 1e6, decimals: value % 1e6 === 0 ? 0 : 1, unit: "triệu" };
  return { value, decimals: 0, unit: "đồng" };
}
