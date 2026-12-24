"use client";

import { useEffect, useState } from "react";
import { MODAL_INPUT, ModalField, Skeleton } from "@/components/ui";
import { getViewingSlots, toLocalInput, type ViewingSlots } from "@/lib/api";
import { dayLabel, formatDate, formatTime, vnDayKey } from "@/lib/time";

// Chọn giờ xem nhà cho nhân viên: bấm khung giờ còn trống, hoặc "Giờ khác" để tự nhập. Khung có sẵn theo luật của khách
// (đặt trước 3 giờ làm việc, trong 14 ngày); nhân viên được chọn giờ sát hơn nên luôn phải còn ô tự nhập.
// value / onChange là thời điểm ISO; chuỗi rỗng là chưa chọn.
export default function SlotPicker({ propertyId, currentTime, value, onChange }: { propertyId: number | null; currentTime?: string; value: string; onChange: (iso: string) => void }) {
  const [loaded, setLoaded] = useState<{ propertyId: number; slots: ViewingSlots | null } | null>(null);
  const [day, setDay] = useState("");
  const [manual, setManual] = useState(false);
  const [typed, setTyped] = useState(currentTime ? toLocalInput(currentTime) : "");

  useEffect(() => {
    if (propertyId === null) return;
    let cancelled = false;
    getViewingSlots(propertyId)
      .then((slots) => {
        if (!cancelled) setLoaded({ propertyId, slots });
      })
      // Căn đang giữ cọc hoặc lỗi mạng: không có khung sẵn, dùng ô tự nhập
      .catch(() => {
        if (!cancelled) setLoaded({ propertyId, slots: null });
      });
    return () => {
      cancelled = true;
    };
  }, [propertyId]);

  if (propertyId === null) return <p className="text-sm text-slate-500">Chọn căn nhà trước để xem khung giờ còn trống.</p>;
  const ready = loaded?.propertyId === propertyId ? loaded : null;
  if (!ready) {
    return (
      <div role="status" aria-label="Đang tải khung giờ" className="space-y-2">
        <Skeleton className="h-14 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
    );
  }

  const days = (ready.slots?.days ?? []).filter((d) => d.slots.some((s) => s.available));
  const typing = manual || days.length === 0;
  const shown = days.find((d) => d.date === day) ?? days.find((d) => currentTime && d.date === vnDayKey(currentTime)) ?? days[0];

  function type(next: string) {
    setTyped(next);
    const date = new Date(`${next}:00+07:00`);
    onChange(next.length === 16 && !Number.isNaN(date.getTime()) ? date.toISOString() : "");
  }

  return (
    <div className="space-y-3">
      {!typing && shown && (
        <>
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-slate-900">Ngày xem</p>
            <div role="group" aria-label="Chọn ngày" className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:thin]">
              {days.map((d) => {
                const on = d.date === shown.date;
                return (
                  <button
                    key={d.date}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setDay(d.date)}
                    className={`min-w-[74px] shrink-0 rounded-xl border-[1.5px] px-2 py-1.5 text-center transition ${on ? "border-[#1d4ed8] bg-[#1d4ed8] text-white" : "border-slate-200 text-slate-900 hover:border-brand-500"}`}
                  >
                    <span className={`block text-xs ${on ? "text-white" : "text-slate-500"}`}>{dayLabel(d.slots[0].start).split(",")[0]}</span>
                    <span className="block text-[15px] font-bold">{formatDate(d.slots[0].start).slice(0, 5)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-slate-900">
              Giờ xem <span className="font-normal text-slate-500">(giờ gạch ngang đã có lịch)</span>
            </p>
            <div role="group" aria-label="Chọn khung giờ" className="grid grid-cols-4 gap-2">
              {shown.slots.map((s) => {
                const on = value === s.start;
                return (
                  <button
                    key={s.start}
                    type="button"
                    disabled={!s.available}
                    aria-pressed={on}
                    onClick={() => onChange(s.start)}
                    className={`min-h-11 rounded-[11px] border-[1.5px] font-semibold transition disabled:cursor-not-allowed disabled:text-slate-500 disabled:line-through disabled:opacity-60 sm:min-h-10 ${
                      on ? "border-[#2563eb] bg-brand-50 text-brand-700" : "border-slate-200 text-slate-900 enabled:hover:border-brand-500"
                    }`}
                  >
                    {formatTime(s.start)}
                    {!s.available && <span className="sr-only"> đã có lịch</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
      {typing && (
        <ModalField id="slot-manual" label="Ngày và giờ xem" hint="Giờ Việt Nam, từ 08:00 đến 19:00.">
          <input id="slot-manual" type="datetime-local" className={MODAL_INPUT} value={typed} onChange={(e) => type(e.target.value)} />
        </ModalField>
      )}
      {days.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setManual(!manual);
            // Đổi cách chọn thì bỏ giờ đang chọn, tránh gửi giờ không còn thấy trên màn hình
            if (manual) onChange("");
            else type(typed);
          }}
          className="min-h-11 text-[13px] font-semibold text-brand-700 underline underline-offset-4 sm:min-h-8"
        >
          {manual ? "Chọn từ khung giờ còn trống" : "Giờ khác, tự nhập"}
        </button>
      )}
    </div>
  );
}
