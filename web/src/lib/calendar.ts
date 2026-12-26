import type { OwnScheduleRow, ScheduleRow } from "@/lib/api";
import { vnDayKey } from "@/lib/time";

// Phép tính cho trang Lịch xem. Ngày là chuỗi "2026-12-24" theo giờ Việt Nam; cộng trừ ngày tính bằng UTC nên không
// phụ thuộc múi giờ của máy người xem.

const DAY_MS = 86400000;
const toUtc = (key: string) => Date.parse(`${key}T00:00:00Z`);
const toKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (key: string, n: number) => toKey(toUtc(key) + n * DAY_MS);

// Thứ Hai của tuần chứa ngày này
export function weekStart(key: string): string {
  return addDays(key, -((new Date(toUtc(key)).getUTCDay() + 6) % 7));
}

export function weekDays(key: string): string[] {
  const start = weekStart(key);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

// Cùng ngày ở tháng khác; tháng ngắn hơn thì lấy ngày cuối tháng
export function addMonths(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return toKey(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}

// Các ngày của tháng, thêm ngày tháng trước và sau cho đủ tuần
export function monthDays(key: string): string[] {
  const start = weekStart(`${key.slice(0, 7)}-01`);
  const days: string[] = [];
  for (let day = start; day.slice(0, 7) <= key.slice(0, 7); day = addDays(day, 7)) {
    for (let i = 0; i < 7; i++) days.push(addDays(day, i));
  }
  return days;
}

export const WEEKDAYS = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"];
export const WEEKDAYS_SHORT = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

export const shortDate = (key: string) => `${key.slice(8)}/${key.slice(5, 7)}`;
export const monthTitle = (key: string) => `Tháng ${Number(key.slice(5, 7))}, ${key.slice(0, 4)}`;
export const weekTitle = (key: string) => {
  const days = weekDays(key);
  return `${shortDate(days[0])} đến ${shortDate(days[6])}`;
};
// "Thứ Bảy, 26/12"
export const dayTitle = (key: string) => `${WEEKDAYS[(new Date(toUtc(key)).getUTCDay() + 6) % 7]}, ${shortDate(key)}`;

// Số phút từ 00:00 giờ Việt Nam
export function vnMinutes(value: string | number): number {
  const d = new Date(new Date(value).getTime() + 7 * 3600000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

// ---- Tình trạng một buổi xem trên lịch ----

export type SlotState = "PENDING" | "CONFIRMED" | "TODO" | "ATTENDED" | "NO_SHOW" | "CANCELLED";

export const SLOT_STATES: { value: SlotState; label: string }[] = [
  { value: "PENDING", label: "Chờ duyệt" },
  { value: "CONFIRMED", label: "Đã chốt" },
  { value: "TODO", label: "Quá giờ, cần xử lý" },
  { value: "ATTENDED", label: "Khách đã đến" },
  { value: "NO_SHOW", label: "Khách không đến" },
  { value: "CANCELLED", label: "Đã huỷ" },
];
export const SLOT_LABEL = Object.fromEntries(SLOT_STATES.map((s) => [s.value, s.label])) as Record<SlotState, string>;

export function slotState(row: ScheduleRow, now: number): SlotState {
  if (row.viewingStatus !== "NEW") return row.viewingStatus;
  // Hồ sơ đã đóng nhưng buổi xem chưa ghi kết quả: không còn hiệu lực
  if (isOff(row)) return "CANCELLED";
  if (new Date(row.viewingTime).getTime() <= now) return "TODO";
  return row.leadStatus === "NEW" ? "PENDING" : "CONFIRMED";
}

// Tiêu đề buổi xem: khách của mình thì tên khách, khách người khác thì tên sale đang bận
export const slotTitle = (row: ScheduleRow) =>
  row.canOpen ? row.leadName : row.assignedUserName ? `Lịch của ${row.assignedUserName}` : "Lịch chưa phân công";

// Bản ngắn cho ô lưới tuần, tháng: chỉ tên gọi của sale ("Hà"), ô viền đứt cho biết là lịch của người khác
export const slotShort = (row: ScheduleRow) =>
  row.canOpen ? row.leadName : row.assignedUserName ? row.assignedUserName.trim().split(/\s+/).at(-1)! : "Chưa giao";

export const canReschedule = (row: ScheduleRow, now: number): row is OwnScheduleRow =>
  row.canOpen && (row.leadStatus === "NEW" || row.leadStatus === "CONFIRMED") && row.viewingStatus === "NEW" && new Date(row.viewingTime).getTime() >= now;

export function groupByDay(rows: ScheduleRow[]): Map<string, ScheduleRow[]> {
  const map = new Map<string, ScheduleRow[]>();
  for (const row of rows) {
    const key = vnDayKey(row.viewingTime);
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
}

// ---- Xếp các buổi trùng giờ cạnh nhau trong một cột ngày ----

export const VIEWING_MINUTES = 60;
const MAX_LANES = 3;

export interface Placed {
  row: ScheduleRow;
  start: number;
  lane: number;
  lanes: number;
}
export interface Overflow {
  start: number;
  lane: number;
  lanes: number;
  count: number;
}

const isOff = (row: ScheduleRow) => row.viewingStatus === "CANCELLED" || (row.viewingStatus === "NEW" && row.leadStatus === "LOST");

// Ô hẹp không đủ chỗ cho cả họ tên: giữ phần tên gọi ("Nguyễn Thị Hồng Thảo" còn "Hồng Thảo" hoặc "Thảo")
export function tightName(name: string, lanes: number): string {
  return lanes < 2 ? name : name.trim().split(/\s+/).slice(lanes === 2 ? -2 : -1).join(" ");
}

// Cùng giờ thì buổi đã huỷ xếp sau để không chiếm chỗ của buổi còn hiệu lực. Quá 3 buổi trùng nhau thì phần còn lại gom vào một ô "+n"
export function placeDay(rows: ScheduleRow[]): { placed: Placed[]; more: Overflow[] } {
  const placed: Placed[] = [];
  const more: Overflow[] = [];
  let cluster: { row: ScheduleRow; start: number; lane: number }[] = [];
  let ends: number[] = [];

  const flush = () => {
    if (cluster.length === 0) return;
    const over = ends.length > MAX_LANES;
    const lanes = Math.min(ends.length, MAX_LANES);
    const hidden = over ? cluster.filter((c) => c.lane >= MAX_LANES - 1) : [];
    for (const c of cluster) if (!hidden.includes(c)) placed.push({ ...c, lanes });
    if (hidden.length > 0) more.push({ start: hidden[0].start, lane: MAX_LANES - 1, lanes, count: hidden.length });
    cluster = [];
    ends = [];
  };

  const ordered = [...rows].sort((a, b) => vnMinutes(a.viewingTime) - vnMinutes(b.viewingTime) || Number(isOff(a)) - Number(isOff(b)));
  for (const row of ordered) {
    const start = vnMinutes(row.viewingTime);
    if (ends.length > 0 && ends.every((end) => end <= start)) flush();
    const free = ends.findIndex((end) => end <= start);
    const lane = free === -1 ? ends.length : free;
    ends[lane] = start + VIEWING_MINUTES;
    cluster.push({ row, start, lane });
  }
  flush();
  return { placed, more };
}

// Khung giờ hiện trên lịch: giờ xem nhà 08:00 đến 20:00, nới ra khi có buổi nằm ngoài
export function hourRange(rows: ScheduleRow[]): { from: number; to: number } {
  let from = 8;
  let to = 20;
  for (const row of rows) {
    const start = vnMinutes(row.viewingTime);
    from = Math.min(from, Math.floor(start / 60));
    to = Math.max(to, Math.min(24, Math.ceil((start + VIEWING_MINUTES) / 60)));
  }
  return { from, to };
}
