"use client";

import { useEffect, useState } from "react";
import { useSubmit } from "@/components/LeadActionModals";
import SlotPicker from "@/components/SlotPicker";
import { Icon, Modal, MODAL_INPUT, ModalField, ModalForm, Skeleton } from "@/components/ui";
import { bookViewing, formatVnd, getProperties, getSchedule, withMail, type LeadDetail, type Property, type ScheduleRow } from "@/lib/api";
import { matchesQuery } from "@/lib/property";
import { formatShort } from "@/lib/time";

interface BookProps {
  lead: LeadDetail;
  onClose: () => void;
  onDone: (message: string, call?: boolean) => void;
}

// Nhân viên đặt lịch hộ khách đang tư vấn (khách gọi điện, nhắn Zalo). Đặt xong là lịch đã chốt, không cần duyệt lại.
export default function BookViewingModal({ open, ...rest }: BookProps & { open: boolean }) {
  return (
    <Modal open={open} onClose={rest.onClose} width={620} icon="calendar" title="Đặt lịch xem nhà" description={`${rest.lead.name} · ${rest.lead.phone}`}>
      <BookForm {...rest} />
    </Modal>
  );
}

const MINUTE = 60000;

// Báo trước điều backend sẽ từ chối: cùng căn cách dưới 60 phút, cùng sale ở căn khác cách dưới 90 phút (booking-rules.ts)
function findConflict(rows: ScheduleRow[], propertyId: number, saleId: number | null, time: string): string | null {
  const at = new Date(time).getTime();
  for (const row of rows) {
    const gap = Math.abs(new Date(row.viewingTime).getTime() - at);
    const waiting = row.viewingStatus === "NEW" && (row.leadStatus === "NEW" || row.leadStatus === "CONFIRMED");
    if (row.propertyId === propertyId) {
      if (waiting && gap < 60 * MINUTE) return `Căn này đã có khách hẹn xem lúc ${formatShort(row.viewingTime)}. Chọn giờ cách ít nhất 60 phút.`;
    } else if (saleId !== null && row.assignedUserId === saleId && (waiting || row.viewingStatus === "ATTENDED") && gap < 90 * MINUTE) {
      return `${row.assignedUserName ?? "Người phụ trách"} đang có buổi xem ${row.propertyName} lúc ${formatShort(row.viewingTime)}. Chọn giờ cách ít nhất 90 phút.`;
    }
  }
  return null;
}

function BookForm({ lead, ...rest }: BookProps) {
  const { busy, error, submit } = useSubmit(rest);
  const [properties, setProperties] = useState<Property[] | null>(null);
  const [schedule, setSchedule] = useState<ScheduleRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState("");
  const [time, setTime] = useState("");

  useEffect(() => {
    let active = true;
    getProperties()
      .then((data) => {
        if (active) setProperties(data.filter((p) => p.status === "AVAILABLE"));
      })
      .catch((e: unknown) => {
        if (active) setLoadError(e instanceof Error ? e.message : "Không tải được danh sách nhà.");
      });
    // Không tải được lịch thì chỉ mất lời báo trước; backend vẫn chặn trùng giờ khi lưu
    getSchedule()
      .then((data) => {
        if (active) setSchedule(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const chosen = properties?.find((p) => String(p.id) === picked) ?? null;
  // Căn khách đã quan tâm lên đầu
  const interested = new Set(lead.interestedPropertyIds ?? []);
  const found = (properties ?? []).filter((p) => matchesQuery(p, query)).sort((a, b) => Number(interested.has(b.id)) - Number(interested.has(a.id)));
  const conflict = chosen && time ? findConflict(schedule, chosen.id, lead.assignedUserId, time) : null;

  return (
    <ModalForm
      submitLabel={time ? `Đặt lịch ${formatShort(time)}` : "Đặt lịch xem"}
      busyLabel="Đang đặt…"
      busy={busy}
      disabled={!chosen || !time || conflict !== null}
      dirty={picked !== "" || time !== ""}
      error={error ?? loadError}
      status={!chosen ? "Chọn căn nhà." : !time ? "Chọn giờ xem." : undefined}
      onSubmit={() =>
        void submit(async () => {
          if (!chosen) throw new Error("Chọn căn nhà khách muốn xem.");
          if (new Date(time).getTime() < Date.now()) throw new Error("Giờ xem phải ở trong tương lai.");
          const { mail } = await bookViewing(lead.id, chosen.id, time);
          return withMail(`Đã chốt lịch xem ${chosen.name} lúc ${formatShort(time)}.`, mail, "Khách đang được gửi thư xác nhận.");
        })
      }
    >
      {chosen ? (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3.5 py-3">
          <div className="min-w-0">
            <p className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{chosen.name}</p>
            <p className="text-xs text-slate-600 [overflow-wrap:anywhere]">{chosen.address}</p>
          </div>
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={() => {
              setPicked("");
              setTime("");
            }}
            className="min-h-11 shrink-0 text-[13px] font-semibold text-brand-700 underline underline-offset-4 disabled:opacity-60"
          >
            Chọn căn khác
          </button>
        </div>
      ) : (
        <>
          <ModalField id="book-search" label="Tìm căn nhà">
            <input id="book-search" type="search" autoComplete="off" className={MODAL_INPUT} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tên hoặc địa chỉ" />
          </ModalField>
          {!properties && !loadError && <Skeleton className="h-56 rounded-xl" />}
          {properties && (
            <>
              <p role="status" className="text-[13px] text-slate-600">
                {found.length === 0 ? "Không có căn đang bán nào khớp." : `${found.length} căn đang bán`}
              </p>
              {found.length > 0 && (
                <ul aria-label="Căn khách muốn xem" className="max-h-[19rem] space-y-2 overflow-y-auto overscroll-contain p-0.5">
                  {found.map((p) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => setPicked(String(p.id))} className="flex min-h-11 w-full items-center gap-3 rounded-xl border-[1.5px] border-slate-200 px-3 py-2 text-left transition hover:border-brand-500">
                        <Icon name="home" className="h-5 w-5 shrink-0 text-brand-700" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-semibold text-slate-900 [overflow-wrap:anywhere]">{p.name}</span>
                          <span className="block text-xs text-slate-600 [overflow-wrap:anywhere]">{[interested.has(p.id) && "Khách đang quan tâm", formatVnd(p.price), p.address].filter(Boolean).join(" · ")}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
      {chosen && <SlotPicker key={chosen.id} propertyId={chosen.id} value={time} onChange={setTime} />}
      {conflict && (
        <p role="alert" className="rounded-xl bg-amber-100 px-3 py-2.5 text-[13px] font-medium text-amber-800">
          {conflict}
        </p>
      )}
      <p className="flex items-center gap-2 rounded-xl bg-blue-50 px-3 py-2.5 text-[13px] text-blue-800">
        <Icon name={lead.email ? "mail" : "phone"} className="h-[18px] w-[18px] shrink-0" />
        {lead.email ? "Lịch được chốt ngay. Khách nhận thư xác nhận kèm link quản lý lịch." : "Lịch được chốt ngay. Khách không có email, bạn gọi điện báo khách."}
      </p>
    </ModalForm>
  );
}
