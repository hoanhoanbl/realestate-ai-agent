"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RescheduleModal } from "@/components/RescheduleControl";
import DayPanel from "@/components/schedule/DayPanel";
import MonthView, { MiniMonth } from "@/components/schedule/MonthView";
import ScheduleTable from "@/components/schedule/ScheduleTable";
import ViewingModal from "@/components/schedule/ViewingModal";
import WeekView from "@/components/schedule/WeekView";
import { Alert, Icon, Skeleton } from "@/components/ui";
import { getSchedule, type ActionResult, type OwnScheduleRow, type ScheduleRow } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { addDays, addMonths, groupByDay, monthDays, monthTitle, SLOT_STATES, slotState, weekDays, weekTitle, shortDate, type SlotState } from "@/lib/calendar";
import { vnDayKey } from "@/lib/time";

type View = "WEEK" | "MONTH" | "LIST";
const VIEWS: { value: View; label: string }[] = [
  { value: "WEEK", label: "Tuần" },
  { value: "MONTH", label: "Tháng" },
  { value: "LIST", label: "Danh sách" },
];

const NEXT_COUNT = 6;
const POLL_MS = 15000;

export default function SchedulePage() {
  const me = useSession()?.user.id;
  // `now` đặt khi tải xong và nhích mỗi phút, dùng cho vạch giờ hiện tại và để biết buổi nào đã qua giờ
  const [allRows, setAllRows] = useState<ScheduleRow[] | null>(null);
  // "Lịch của tôi": chỉ các buổi của khách mình phụ trách
  const [onlyMine, setOnlyMine] = useState(false);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<ActionResult | null>(null);
  const [version, setVersion] = useState(0);

  const [view, setView] = useState<View>("WEEK");
  // null là hôm nay
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState<SlotState | null>(null);
  // Buổi đang mở popup; giữ lại sau khi đóng để popup còn nội dung trong lúc mờ dần
  const [active, setActive] = useState<ScheduleRow | null>(null);
  const [popup, setPopup] = useState<"DETAIL" | "MOVE" | null>(null);

  // Tự tải lại; đang mở popup thì dừng để nội dung không đổi giữa chừng, đóng popup là tải lại ngay
  const paused = popup !== null;
  useEffect(() => {
    if (paused) return;
    let cancelled = false;
    function load() {
      getSchedule()
        .then((data) => {
          if (cancelled) return;
          setAllRows(data);
          setNow(Date.now());
          setError(null);
        })
        .catch((e: unknown) => {
          if (!cancelled) setError(e instanceof Error ? e.message : "Lỗi không xác định.");
        });
    }
    const timer = window.setInterval(load, POLL_MS);
    load();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [version, paused]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow((v) => (v === 0 ? v : Date.now())), 60000);
    return () => window.clearInterval(timer);
  }, []);

  // Dòng báo đã đổi giờ tự ẩn sau vài giây; còn phải gọi khách thì giữ lại
  useEffect(() => {
    if (!notice || notice.call) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const open = useCallback((row: ScheduleRow) => {
    setActive(row);
    setPopup("DETAIL");
  }, []);
  const move = useCallback((row: OwnScheduleRow) => {
    setActive(row);
    setPopup("MOVE");
  }, []);
  const close = useCallback(() => setPopup(null), []);

  const rows = useMemo(() => (onlyMine && allRows ? allRows.filter((r) => r.assignedUserId === me) : allRows), [allRows, onlyMine, me]);

  const today = now === 0 ? null : vnDayKey(new Date(now));
  const day = picked ?? today;

  const shown = useMemo(() => (rows ?? []).filter((r) => filter === null || slotState(r, now) === filter), [rows, filter, now]);
  const byDay = useMemo(() => groupByDay(shown), [shown]);

  // Số lịch từng tình trạng trong tuần hoặc tháng đang xem
  const counts = useMemo(() => {
    const result = new Map<SlotState, number>();
    if (!day || !rows) return result;
    const days = new Set(view === "MONTH" ? monthDays(day).filter((d) => d.slice(0, 7) === day.slice(0, 7)) : weekDays(day));
    for (const row of rows) {
      if (!days.has(vnDayKey(row.viewingTime))) continue;
      const state = slotState(row, now);
      result.set(state, (result.get(state) ?? 0) + 1);
    }
    return result;
  }, [rows, day, view, now]);

  const step = (n: number) => {
    if (day) setPicked(view === "MONTH" ? addMonths(day, n) : addDays(day, n * 7));
  };

  const loaded = rows !== null && today !== null && day !== null;
  // Các buổi còn chờ xem sau ngày đang chọn (không sớm hơn hôm nay)
  const next = loaded
    ? shown
        .filter((r) => {
          const key = vnDayKey(r.viewingTime);
          const state = slotState(r, now);
          return key > day && key >= today && (state === "PENDING" || state === "CONFIRMED");
        })
        .slice(0, NEXT_COUNT)
    : [];
  const weekEmpty = loaded && view === "WEEK" && weekDays(day).every((d) => !byDay.has(d));
  const nearest = next[0] ? vnDayKey(next[0].viewingTime) : null;

  return (
    <section className="cal-root">
      <div className="cal-page" data-view={view}>
        <header className="cal-bar">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Lịch xem nhà</h1>
          {view !== "LIST" && (
            <div className="cal-nav">
              <button type="button" className="cal-btn" onClick={() => setPicked(null)} disabled={!loaded || picked === null || picked === today}>
                Hôm nay
              </button>
              <button type="button" className="cal-btn cal-btn-icon" aria-label={view === "MONTH" ? "Tháng trước" : "Tuần trước"} onClick={() => step(-1)} disabled={!loaded}>
                <Icon name="chevronLeft" />
              </button>
              <button type="button" className="cal-btn cal-btn-icon" aria-label={view === "MONTH" ? "Tháng sau" : "Tuần sau"} onClick={() => step(1)} disabled={!loaded}>
                <Icon name="chevronRight" />
              </button>
              <p aria-live="polite" className="cal-title">
                {day && (view === "MONTH" ? monthTitle(day) : weekTitle(day))}
                {day && view === "WEEK" && <span className="cal-wide">/{weekDays(day)[6].slice(0, 4)}</span>}
              </p>
            </div>
          )}
          <div role="group" aria-label="Lịch của ai" className="cal-views">
            <button type="button" aria-pressed={!onlyMine} onClick={() => setOnlyMine(false)}>
              Cả nhóm
            </button>
            <button type="button" aria-pressed={onlyMine} onClick={() => setOnlyMine(true)}>
              Lịch của tôi
            </button>
          </div>
          <div role="group" aria-label="Kiểu xem" className="cal-views">
            {VIEWS.map((v) => (
              <button key={v.value} type="button" aria-pressed={view === v.value} onClick={() => setView(v.value)}>
                {v.label}
              </button>
            ))}
          </div>
        </header>

        {error && <Alert>{error}</Alert>}
        {notice && <Alert tone={notice.call ? "warning" : "success"}>{notice.text}</Alert>}

        {view === "LIST" ? (
          <ScheduleTable rows={rows} now={now} failed={error !== null} onReschedule={move} />
        ) : loaded ? (
          <div className="cal-layout">
            <div className="adm-panel cal-main">
              <div role="group" aria-label="Lọc theo tình trạng" className="cal-legend">
                {SLOT_STATES.map((s) => (
                  <button key={s.value} type="button" data-state={s.value} aria-pressed={filter === s.value} onClick={() => setFilter(filter === s.value ? null : s.value)}>
                    <i aria-hidden /> {s.label} <b>{counts.get(s.value) ?? 0}</b>
                  </button>
                ))}
                {filter && (
                  <button type="button" onClick={() => setFilter(null)} className="cal-legend-clear">
                    <Icon name="close" className="h-4 w-4" /> Bỏ lọc
                  </button>
                )}
              </div>
              <div key={view === "MONTH" ? day.slice(0, 7) : weekDays(day)[0]} className="cal-stage">
                {view === "WEEK" ? (
                  <WeekView day={day} today={today} now={now} byDay={byDay} onDay={setPicked} onOpen={open} />
                ) : (
                  <MonthView day={day} today={today} now={now} byDay={byDay} onDay={setPicked} onOpen={open} />
                )}
                {weekEmpty && (
                  <div className="cal-empty">
                    <p>{filter ? "Tuần này không có lịch nào khớp bộ lọc." : onlyMine ? "Tuần này bạn chưa có lịch xem." : "Tuần này chưa có lịch xem."}</p>
                    {nearest && (
                      <button type="button" onClick={() => setPicked(nearest)}>
                        Tới lịch gần nhất, {shortDate(nearest)} <Icon name="arrowRight" className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            <aside className="cal-side">
              {view === "WEEK" && (
                <div className="adm-panel cal-mini-wrap">
                  <div className="cal-mini-bar">
                    <p>{monthTitle(day)}</p>
                    <button type="button" aria-label="Tháng trước" onClick={() => setPicked(addMonths(day, -1))}>
                      <Icon name="chevronLeft" className="h-[18px] w-[18px]" />
                    </button>
                    <button type="button" aria-label="Tháng sau" onClick={() => setPicked(addMonths(day, 1))}>
                      <Icon name="chevronRight" className="h-[18px] w-[18px]" />
                    </button>
                  </div>
                  <MiniMonth day={day} today={today} now={now} byDay={byDay} onDay={setPicked} />
                </div>
              )}
              <DayPanel day={day} today={today} now={now} rows={byDay.get(day) ?? []} next={next} onOpen={open} />
            </aside>
          </div>
        ) : (
          !error && (
            <div role="status" aria-label="Đang tải lịch" className="cal-layout">
              <Skeleton className="cal-main min-h-[480px] rounded-[1.125rem]" />
              <Skeleton className="cal-side min-h-60 rounded-[1.125rem]" />
            </div>
          )
        )}
      </div>

      {active && (
        <>
          <ViewingModal row={active} now={now} open={popup === "DETAIL"} onClose={close} onReschedule={() => setPopup("MOVE")} />
          {active.canOpen && <RescheduleModal
            open={popup === "MOVE"}
            onClose={close}
            viewingId={active.id}
            propertyId={active.propertyId}
            subject={`${active.leadName}, ${active.propertyName}`}
            currentTime={active.viewingTime}
            confirmed={active.leadStatus === "CONFIRMED"}
            onDone={(time, result) => {
              setNotice({ ...result, text: `${active.leadName}: ${result.text}` });
              setPicked(vnDayKey(time));
              setVersion((v) => v + 1);
            }}
          />}
        </>
      )}
    </section>
  );
}
