"use client";

import type { CSSProperties } from "react";
import { hourRange, placeDay, SLOT_LABEL, slotShort, slotState, slotTitle, shortDate, tightName, vnMinutes, WEEKDAYS, WEEKDAYS_SHORT, weekDays } from "@/lib/calendar";
import type { ScheduleRow } from "@/lib/api";
import { formatTime } from "@/lib/time";

interface Props {
  day: string;
  today: string;
  now: number;
  byDay: Map<string, ScheduleRow[]>;
  onDay: (day: string) => void;
  onOpen: (row: ScheduleRow) => void;
}

// Lịch tuần: mỗi cột một ngày, mỗi buổi xem là một ô đặt đúng giờ. Màn hình hẹp chỉ còn hàng ngày để bấm chọn,
// danh sách buổi xem của ngày đó nằm ở DayPanel bên dưới.
export default function WeekView({ day, today, now, byDay, onDay, onOpen }: Props) {
  const days = weekDays(day);
  const { from, to } = hourRange(days.flatMap((d) => byDay.get(d) ?? []));
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const total = (to - from) * 60;
  const at = (minutes: number) => `${((minutes - from * 60) / total) * 100}%`;
  const nowMinutes = vnMinutes(now);
  const showNow = days.includes(today) && nowMinutes >= from * 60 && nowMinutes <= to * 60;

  return (
    <div className="cal-week" style={{ "--hours": hours.length } as CSSProperties}>
      <div className="cal-week-head">
        <span aria-hidden className="cal-corner" />
        {days.map((d, i) => {
          const count = byDay.get(d)?.length ?? 0;
          return (
            <button key={d} type="button" className="cal-day" data-today={d === today || undefined} aria-pressed={d === day} aria-label={`${WEEKDAYS[i]} ${shortDate(d)}, ${count} lịch`} onClick={() => onDay(d)}>
              <span className="cal-day-name">
                <span className="cal-wide">{d === today ? "Hôm nay" : WEEKDAYS[i]}</span>
                <span className="cal-narrow">{WEEKDAYS_SHORT[i]}</span>
              </span>
              <span className="cal-day-num">{Number(d.slice(8))}</span>
              <span className="cal-day-count" data-empty={count === 0 || undefined}>
                <span className="cal-wide">{count > 0 ? `${count} lịch` : "Trống"}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="cal-week-scroll">
        <div className="cal-week-body">
          <div aria-hidden className="cal-hours">
            {hours.map((h) => (
              <span key={h}>{String(h).padStart(2, "0")}:00</span>
            ))}
            {showNow && (
              <b className="cal-now-time" style={{ top: at(nowMinutes) }}>
                {formatTime(new Date(now).toISOString())}
              </b>
            )}
          </div>
          {days.map((d, col) => {
            const { placed, more } = placeDay(byDay.get(d) ?? []);
            return (
              <div key={d} className="cal-col" data-today={d === today || undefined} data-weekend={col > 4 || undefined}>
                {placed.map(({ row, start, lane, lanes }, i) => {
                  const state = slotState(row, now);
                  return (
                    <button
                      key={row.id}
                      type="button"
                      className="cal-slot"
                      data-state={state}
                      data-other={!row.canOpen || undefined}
                      data-tight={lanes > 1 ? lanes : undefined}
                      title={`${formatTime(row.viewingTime)} ${slotTitle(row)}, ${row.propertyName} (${SLOT_LABEL[state]})`}
                      style={{ top: at(start), height: `${(60 / total) * 100}%`, left: `${(lane / lanes) * 100}%`, width: `${100 / lanes}%`, "--i": col + i } as CSSProperties}
                      onClick={() => onOpen(row)}
                    >
                      <span className="cal-slot-in">
                        <b>
                          <span className="cal-slot-time">{formatTime(row.viewingTime)}</span> {tightName(slotShort(row), lanes)}
                        </b>
                        <span>{row.propertyName}</span>
                      </span>
                      <span className="sr-only">, {SLOT_LABEL[state]}</span>
                    </button>
                  );
                })}
                {more.map((m) => (
                  <button key={m.start} type="button" className="cal-slot" data-state="MORE" aria-label={`Còn ${m.count} lịch nữa trong ngày ${shortDate(d)}`} style={{ top: at(m.start), height: `${(60 / total) * 100}%`, left: `${(m.lane / m.lanes) * 100}%`, width: `${100 / m.lanes}%` }} onClick={() => onDay(d)}>
                    <span className="cal-slot-in">
                      <b>+{m.count}</b>
                    </span>
                  </button>
                ))}
                {showNow && d === today && <span aria-hidden className="cal-now" style={{ top: at(nowMinutes) }} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
