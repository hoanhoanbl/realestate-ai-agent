"use client";

import Link from "next/link";
import LevelBadge from "@/components/LevelBadge";
import LeadStatusBadge from "@/components/LeadStatusBadge";
import { Icon, Modal } from "@/components/ui";
import type { ScheduleRow } from "@/lib/api";
import { canReschedule, SLOT_LABEL, slotState, slotTitle, type SlotState } from "@/lib/calendar";
import { dayLabel, formatDate, formatTime } from "@/lib/time";

const HINT: Partial<Record<SlotState, string>> = {
  PENDING: "Lịch chưa duyệt. Cần đổi giờ thì đổi trước, rồi bấm Duyệt ở trang khách.",
  TODO: "Buổi xem đã qua giờ hẹn. Mở trang khách để ghi khách có đến hay không.",
};

// Chi tiết một buổi xem, mở khi bấm vào ô trên lịch
export default function ViewingModal({ row, now, open, onClose, onReschedule }: { row: ScheduleRow; now: number; open: boolean; onClose: () => void; onReschedule: () => void }) {
  const state = slotState(row, now);
  const hint = row.canOpen ? HINT[state] : undefined;
  return (
    <Modal open={open} onClose={onClose} width={480} icon="calendar" title={`${formatTime(row.viewingTime)}, ${dayLabel(row.viewingTime)}`} description={formatDate(row.viewingTime)}>
      <div className="adm-modal-body space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="cal-tag" data-state={state}>
            {SLOT_LABEL[state]}
          </span>
          {row.canOpen && state !== "PENDING" && state !== "CONFIRMED" && <LeadStatusBadge status={row.leadStatus} short />}
          {row.canOpen && <LevelBadge level={row.leadLevel} />}
        </div>
        <div>
          <p className="text-xl font-bold leading-tight text-slate-900 [overflow-wrap:anywhere]">{slotTitle(row)}</p>
          {row.canOpen ? (
            <>
              <a href={`tel:${row.leadPhone}`} className="mt-1 inline-flex min-h-11 items-center gap-2 font-semibold text-brand-700 hover:underline sm:min-h-8">
                <Icon name="phone" className="h-[18px] w-[18px]" /> {row.leadPhone}
              </a>
              <p className="text-sm text-slate-600">Phụ trách: {row.assignedUserName ?? "chưa phân công"}</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-slate-600">Khách do người khác phụ trách nên thông tin khách được ẩn.</p>
          )}
        </div>
        <div className="flex gap-3 rounded-xl bg-slate-50 p-3.5">
          <Icon name="home" className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" />
          <div className="min-w-0">
            <p className="font-semibold text-slate-900">{row.propertyName}</p>
            <p className="mt-0.5 text-sm text-slate-600">{row.propertyAddress}</p>
            {row.propertyStatus === "RESERVED" && row.viewingStatus === "NEW" && <p className="mt-1.5 text-sm font-semibold text-amber-700">Căn đã có người cọc</p>}
          </div>
        </div>
        {hint && <p className="rounded-xl bg-amber-100 px-3.5 py-2.5 text-[13px] font-medium text-amber-800">{hint}</p>}
      </div>
      <footer className="adm-modal-foot">
        {canReschedule(row, now) && (
          <button type="button" onClick={onReschedule} className="adm-modal-btn flex-1">
            <Icon name="clock" className="h-[18px] w-[18px]" /> Đổi giờ
          </button>
        )}
        {row.canOpen ? (
          <Link href={`/admin/leads/${row.leadId}`} onClick={onClose} className="adm-modal-btn flex-1" data-tone="blue">
            Mở trang khách <Icon name="arrowRight" className="h-[18px] w-[18px]" />
          </Link>
        ) : (
          <button type="button" onClick={onClose} className="adm-modal-btn flex-1">
            Đóng
          </button>
        )}
      </footer>
    </Modal>
  );
}
