"use client";

import type { ScheduleRow } from "@/lib/api";
import { dayTitle, monthDays, SLOT_LABEL, slotShort, slotState, slotTitle, WEEKDAYS, WEEKDAYS_SHORT } from "@/lib/calendar";
import { formatTime } from "@/lib/time";

interface Props {
  day: string;
  today: string;
  now: number;
  byDay: Map<string, ScheduleRow[]>;
  onDay: (day: string) => void;
  onOpen: (row: ScheduleRow) => void;
}

const MAX_CHIPS = 3;

// Lịch tháng: ô rộng hiện giờ và tên khách, ô hẹp (điện thoại) chỉ còn chấm màu. Bấm vào ngày để xem ở DayPanel
export default function MonthView({ day, today, now, byDay, onDay, onOpen }: Props) {
  const days = monthDays(day);
  return (
    <div className="cal-month">
      <div aria-hidden className="cal-month-head">
        {WEEKDAYS.map((name, i) => (
          <span key={name}>
            <span className="cal-wide">{name}</span>
            <span className="cal-narrow">{WEEKDAYS_SHORT[i]}</span>
          </span>
        ))}
      </div>
      <div className="cal-month-grid">
        {days.map((d) => {
          const rows = byDay.get(d) ?? [];
          const shown = rows.length > MAX_CHIPS ? rows.slice(0, MAX_CHIPS - 1) : rows;
          return (
            <div key={d} className="cal-cell" data-today={d === today || undefined} data-out={d.slice(0, 7) !== day.slice(0, 7) || undefined} data-on={d === day || undefined}>
              <button type="button" className="cal-cell-day" aria-pressed={d === day} aria-label={`${dayTitle(d)}, ${rows.length} lịch`} onClick={() => onDay(d)}>
                <span>{Number(d.slice(8))}</span>
              </button>
              <Dots rows={rows} now={now} />
              <div className="cal-chips">
                {shown.map((row) => {
                  const state = slotState(row, now);
                  return (
                    <button key={row.id} type="button" className="cal-chip" data-state={state} data-other={!row.canOpen || undefined} title={`${slotTitle(row)}, ${row.propertyName} (${SLOT_LABEL[state]})`} onClick={() => onOpen(row)}>
                      <b>{formatTime(row.viewingTime)}</b> {slotShort(row)}
                    </button>
                  );
                })}
                {rows.length > shown.length && (
                  <button type="button" className="cal-chip" data-state="MORE" onClick={() => onDay(d)}>
                    +{rows.length - shown.length} lịch nữa
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Dots({ rows, now }: { rows: ScheduleRow[]; now: number }) {
  if (rows.length === 0) return null;
  return (
    <span aria-hidden className="cal-dots">
      {rows.slice(0, 3).map((row) => (
        <i key={row.id} data-state={slotState(row, now)} />
      ))}
    </span>
  );
}

// Lịch tháng nhỏ ở cột bên, để nhảy tới một tuần khác
export function MiniMonth({ day, today, now, byDay, onDay }: Omit<Props, "onOpen">) {
  const week = monthDays(day);
  return (
    <div className="cal-mini">
      <div aria-hidden className="cal-mini-head">
        {WEEKDAYS_SHORT.map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <div className="cal-mini-grid">
        {week.map((d) => {
          const rows = byDay.get(d) ?? [];
          return (
            <button key={d} type="button" aria-pressed={d === day} data-today={d === today || undefined} data-out={d.slice(0, 7) !== day.slice(0, 7) || undefined} aria-label={`${dayTitle(d)}, ${rows.length} lịch`} onClick={() => onDay(d)}>
              {Number(d.slice(8))}
              <Dots rows={rows} now={now} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
