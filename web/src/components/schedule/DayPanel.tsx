"use client";

import { Icon } from "@/components/ui";
import type { ScheduleRow } from "@/lib/api";
import { dayTitle, SLOT_LABEL, slotState, slotTitle } from "@/lib/calendar";
import { dayLabel, formatTime, vnDayKey } from "@/lib/time";

interface Props {
  day: string;
  today: string;
  now: number;
  rows: ScheduleRow[];
  // Các buổi còn hiệu lực sau ngày đang chọn
  next: ScheduleRow[];
  onOpen: (row: ScheduleRow) => void;
}

// Danh sách buổi xem của ngày đang chọn, rồi tới các buổi gần nhất sau đó
export default function DayPanel({ day, today, now, rows, next, onOpen }: Props) {
  return (
    <section aria-label="Lịch của ngày đang chọn" className="adm-panel cal-agenda">
      <h2 className="cal-agenda-title">
        {day === today ? `Hôm nay, ${dayTitle(day)}` : dayTitle(day)}
        <span className="adm-count">{rows.length}</span>
      </h2>
      {rows.length > 0 ? (
        <ul>
          {rows.map((row) => (
            <Item key={row.id} row={row} now={now} onOpen={onOpen} />
          ))}
        </ul>
      ) : (
        <p className="cal-agenda-empty">
          <Icon name="calendar" className="h-5 w-5" /> Ngày này chưa có lịch xem.
        </p>
      )}
      {next.length > 0 && (
        <>
          <h3 className="cal-agenda-sub">Tiếp theo</h3>
          <ul>
            {next.map((row) => (
              <Item key={row.id} row={row} now={now} withDay onOpen={onOpen} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Item({ row, now, withDay = false, onOpen }: { row: ScheduleRow; now: number; withDay?: boolean; onOpen: (row: ScheduleRow) => void }) {
  const state = slotState(row, now);
  return (
    <li>
      <button type="button" className="cal-item" data-state={state} data-other={!row.canOpen || undefined} onClick={() => onOpen(row)}>
        <span className="cal-item-time">
          <b>{formatTime(row.viewingTime)}</b>
          {withDay && <span>{vnDayKey(row.viewingTime) === vnDayKey(new Date(now + 86400000)) ? dayLabel(row.viewingTime) : dayTitle(vnDayKey(row.viewingTime)).split(", ")[1]}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <b className="block truncate text-sm font-semibold text-slate-900">{slotTitle(row)}</b>
          <span className="block truncate text-[13px] text-slate-600">{row.propertyName}</span>
          <span className="cal-tag" data-state={state}>
            {SLOT_LABEL[state]}
          </span>
          {row.canOpen && <span className="block truncate text-xs text-slate-500">Phụ trách: {row.assignedUserName ?? "chưa phân công"}</span>}
        </span>
        <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-slate-500" />
      </button>
    </li>
  );
}
