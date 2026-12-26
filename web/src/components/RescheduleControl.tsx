"use client";

import { useState } from "react";
import SlotPicker from "@/components/SlotPicker";
import { Icon, Modal, ModalForm } from "@/components/ui";
import { rescheduleViewing, withMail, type ActionResult } from "@/lib/api";
import { formatShort } from "@/lib/time";

interface RescheduleProps {
  viewingId: number;
  propertyId: number;
  currentTime: string;
  confirmed: boolean;
  // Khách và căn nhà, hiện trên đầu popup
  subject?: string;
  // Nhận giờ mới (ISO) và câu báo kết quả sau khi lưu xong
  onDone: (time: string, result: ActionResult) => void;
}

// Nút "Đổi giờ" mở popup chọn giờ mới. Khách đã chốt lịch sẽ nhận email báo giờ mới (do n8n gửi).
export default function RescheduleControl({
  className = "min-h-11 rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 transition hover:bg-slate-50 sm:min-h-9",
  ...rest
}: RescheduleProps & { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        Đổi giờ
      </button>
      <RescheduleModal {...rest} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

// Riêng popup, dùng khi nút mở nằm ở chỗ khác (trang Lịch xem)
export function RescheduleModal({ open, onClose, subject, ...rest }: RescheduleProps & { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} width={560} icon="calendar" title="Đổi giờ xem nhà" description={`${subject ? `${subject} · ` : ""}đang hẹn ${formatShort(rest.currentTime)}`}>
      <RescheduleForm {...rest} onClose={onClose} />
    </Modal>
  );
}

function RescheduleForm({ viewingId, propertyId, currentTime, confirmed, onClose, onDone }: RescheduleProps & { onClose: () => void }) {
  const [time, setTime] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (new Date(time).getTime() < Date.now()) return setError("Giờ mới phải ở trong tương lai.");
    setSaving(true);
    setError(null);
    try {
      const { mail } = await rescheduleViewing(viewingId, time);
      onDone(time, withMail(`Đã đổi giờ xem nhà sang ${formatShort(time)}.`, mail, "Khách đang được gửi thư báo giờ mới."));
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Đổi giờ thất bại.");
      setSaving(false);
    }
  }

  return (
    <ModalForm onSubmit={() => void save()} submitLabel={time ? `Đổi sang ${formatShort(time)}` : "Chọn giờ mới"} busy={saving} disabled={!time} error={error}>
      <SlotPicker propertyId={propertyId} currentTime={currentTime} value={time} onChange={setTime} />
      {confirmed && (
        <p className="flex items-center gap-2 rounded-xl bg-blue-50 px-3 py-2.5 text-[13px] text-blue-800">
          <Icon name="mail" className="h-[18px] w-[18px] shrink-0" /> Khách có email sẽ nhận thư báo giờ mới.
        </p>
      )}
    </ModalForm>
  );
}
