"use client";

import { useEffect, useState } from "react";
import { REASONS } from "@/components/LeadActionModals";
import SlotPicker from "@/components/SlotPicker";
import { ChoiceTiles, Modal, MODAL_INPUT, ModalField, ModalForm, type IconName } from "@/components/ui";
import { FEEDBACK_WORK_OUTCOMES, getProperties, LOST_REASON_LABELS, recordFeedbackWork, type FeedbackWork, type LostReason, type Property } from "@/lib/api";

const message = (e: unknown) => e instanceof Error ? e.message : "Không xử lý được yêu cầu";
const vnIso = (value: string) => {
  if (!value) throw new Error("Vui lòng chọn đầy đủ ngày và giờ.");
  const date = new Date(`${value}+07:00`);
  if (!Number.isFinite(date.getTime())) throw new Error("Ngày giờ không hợp lệ, vui lòng chọn lại.");
  return date.toISOString();
};

export const OUTCOME_ICONS: Record<string, IconName> = { CONTACTED: "phone", NEXT_VIEWING: "calendar", NEEDS_TIME: "clock", UNREACHABLE: "phoneOff", NOT_BUYING: "userX" };

function WorkForm({ work, initial, onClose, onSaved }: { work: FeedbackWork; initial: string; onClose: () => void; onSaved: () => void }) {
  const [outcome, setOutcome] = useState(initial);
  const [note, setNote] = useState("");
  const [complete, setComplete] = useState(false);
  const [due, setDue] = useState("");
  const [property, setProperty] = useState("");
  const [time, setTime] = useState("");
  const [reason, setReason] = useState<LostReason | "">("");
  const [properties, setProperties] = useState<Property[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    getProperties().then(p => { if (active) setProperties(p.filter(x => x.status === "AVAILABLE")); })
      .catch(e => { if (active) setError(message(e)); });
    return () => { active = false; };
  }, []);
  const needsDate = ["NEEDS_TIME", "UNREACHABLE"].includes(outcome) || (outcome === "CONTACTED" && !complete);
  async function save() {
    setBusy(true); setError(null);
    try {
      if (outcome === "NEXT_VIEWING" && !time) throw new Error("Vui lòng chọn giờ xem.");
      await recordFeedbackWork(work.id, { version: work.version, outcome, note,
        ...(outcome === "CONTACTED" ? { complete } : {}),
        ...(needsDate ? { nextDueAt: vnIso(due) } : {}),
        ...(outcome === "NOT_BUYING" && reason ? { lostReason: reason } : {}),
        ...(outcome === "NEXT_VIEWING" ? { propertyId: Number(property), viewingTime: time } : {}) });
      onClose(); onSaved();
    } catch (e) { setError(message(e)); setBusy(false); }
  }
  return (
    <ModalForm onSubmit={() => void save()} submitLabel={outcome === "NEXT_VIEWING" ? "Tạo lịch và hoàn tất việc" : "Lưu kết quả"} tone={outcome === "NOT_BUYING" ? "red" : "blue"} busy={busy} dirty={note !== ""} error={error}>
      <ChoiceTiles name="fw-outcome" legend="Kết quả liên hệ" required value={outcome} onChange={setOutcome}
        options={Object.entries(FEEDBACK_WORK_OUTCOMES).filter(([k]) => k !== "CLOSED").map(([value, label]) => ({ value, label, icon: OUTCOME_ICONS[value] }))} />
      <ModalField id="fw-note" label="Nội dung trao đổi" required>
        <textarea id="fw-note" className={MODAL_INPUT} rows={3} required maxLength={2000} value={note} onChange={e => setNote(e.target.value)} placeholder="Khách nói gì, cần gì tiếp theo?" />
      </ModalField>
      {outcome === "CONTACTED" && (
        <label className="adm-tile">
          <input type="checkbox" checked={complete} onChange={e => setComplete(e.target.checked)} className="h-5 w-5 shrink-0 accent-blue-600" />
          <span className="text-[13px] font-semibold">Đã xử lý xong, không cần gọi tiếp</span>
        </label>
      )}
      {needsDate && (
        <ModalField id="fw-due" label="Hạn liên hệ tiếp" required hint="Giờ Việt Nam.">
          <input id="fw-due" className={MODAL_INPUT} type="datetime-local" required value={due} onChange={e => setDue(e.target.value)} />
        </ModalField>
      )}
      {outcome === "NEXT_VIEWING" && <>
        <ModalField id="fw-property" label="Căn nhà muốn xem tiếp" required icon="home">
          <select id="fw-property" className={MODAL_INPUT} required value={property} onChange={e => { setProperty(e.target.value); setTime(""); }}>
            <option value="">Chọn căn đang bán</option>{properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </ModalField>
        <SlotPicker propertyId={property ? Number(property) : null} value={time} onChange={setTime} />
        <p className="text-xs text-slate-600">Lưu sẽ tạo lịch chờ duyệt, kiểm tra trùng giờ và lịch đang mở của khách. Sau đó xử lý lịch theo luồng đặt lịch hiện có.</p>
      </>}
      {outcome === "NOT_BUYING" && <>
        <ModalField id="fw-reason" label="Lý do không mua" required>
          <select id="fw-reason" className={MODAL_INPUT} required value={reason} onChange={e => setReason(e.target.value as LostReason | "")}>
            <option value="">Chọn lý do</option>{REASONS.map(r => <option key={r} value={r}>{LOST_REASON_LABELS[r]}</option>)}
          </select>
        </ModalField>
        <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-[13px] text-rose-700">Lưu sẽ đóng hồ sơ khách với lý do này, hủy lịch đang chờ và yêu cầu đổi giờ còn mở. Hợp đồng còn hiệu lực phải được xử lý trước.</p>
      </>}
    </ModalForm>
  );
}

// Việc không còn cần xử lý: đã hoàn tất, hoặc hồ sơ khách đã đóng
export const workClosed = (work: FeedbackWork) => work.status === "COMPLETED" || ["LOST", "SIGNED"].includes(work.leadStatus);

// initial: kết quả chọn sẵn khi mở từ nút của kết quả đó
export default function WorkModal({ work, open, initial = "CONTACTED", onClose, onSaved }: { work: FeedbackWork; open: boolean; initial?: string; onClose: () => void; onSaved: () => void }) {
  return (
    <Modal open={open} onClose={onClose} width={600} icon="phone" title="Ghi kết quả liên hệ" description={`${work.leadName} · Việc #${work.id}`}>
      <WorkForm key={work.version} work={work} initial={initial} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}
