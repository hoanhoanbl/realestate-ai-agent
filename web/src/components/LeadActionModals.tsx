"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import SlotPicker from "@/components/SlotPicker";
import { Avatar, ChoiceTiles, Modal, MODAL_INPUT, ModalField, ModalForm, Money, Skeleton, type IconName } from "@/components/ui";
import {
  CONTACT_ATTEMPT_OPTIONS,
  createContract,
  formatVnd,
  getAssignees,
  LOST_REASON_LABELS,
  MANUAL_LOST_REASONS,
  PROPERTY_STATUS_LABELS,
  reassignLead,
  recordAttendance,
  setLeadStatus,
  withMail,
  type ActionResult,
  type AssigneeOption,
  type ContactAttemptResult,
  type LeadDetail,
  type LostReason,
} from "@/lib/api";
import { formatShort } from "@/lib/time";

// Các popup thao tác với một khách (trang chi tiết khách). onDone nhận câu báo kết quả để thẻ việc cần làm hiện lại

interface ActionModalProps {
  lead: LeadDetail;
  open: boolean;
  onClose: () => void;
  onDone: (message: string, call?: boolean) => void;
}

type FormProps = Omit<ActionModalProps, "open">;

// Chạy thao tác, báo lỗi ngay trong popup, xong thì đóng
export function useSubmit({ onClose, onDone }: Pick<FormProps, "onClose" | "onDone">) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(action: () => Promise<string | ActionResult>) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      onClose();
      if (typeof result === "string") onDone(result);
      else onDone(result.text, result.call);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Thao tác thất bại.");
      setBusy(false);
    }
  }
  return { busy, error, submit };
}

// ---- Không mua ----

const REASON_ICONS: Partial<Record<LostReason, IconName>> = {
  PRICE_TOO_HIGH: "cash",
  CHOSE_OTHER_PROPERTY: "home",
  BOUGHT_ELSEWHERE: "building",
  UNREACHABLE: "phoneOff",
  NO_LONGER_NEEDED: "close",
  OTHER: "dots",
};
// "Lý do khác" để cuối cho dễ quét mắt
export const REASONS = [...MANUAL_LOST_REASONS].sort((a, b) => Number(a === "OTHER") - Number(b === "OTHER"));

export function LoseModal(props: ActionModalProps) {
  return (
    <Modal open={props.open} onClose={props.onClose} width={560} tone="red" icon="userX" title="Khách không mua" description={`Đóng hồ sơ ${props.lead.name}.`}>
      <LoseForm {...props} />
    </Modal>
  );
}

function LoseForm({ lead, ...rest }: FormProps) {
  const { busy, error, submit } = useSubmit(rest);
  const [reason, setReason] = useState<LostReason | "">("");
  const [note, setNote] = useState("");
  return (
    <ModalForm
      tone="red"
      submitLabel="Đóng hồ sơ"
      busy={busy}
      disabled={!reason}
      dirty={note !== ""}
      error={error}
      status={reason ? undefined : "Chọn một lý do."}
      onSubmit={() =>
        void submit(async () => {
          await setLeadStatus(lead.id, "LOST", note.trim() || "Không mua", reason || "OTHER");
          return "Đã chuyển khách sang Không mua.";
        })
      }
    >
      <ChoiceTiles name="lost-reason" legend="Lý do" required value={reason} onChange={setReason} options={REASONS.map((r) => ({ value: r, label: LOST_REASON_LABELS[r], icon: REASON_ICONS[r] }))} />
      <ModalField id="lost-note" label="Ghi chú" optional>
        <textarea id="lost-note" rows={2} maxLength={300} className={MODAL_INPUT} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Khách nói gì khi từ chối?" />
      </ModalField>
    </ModalForm>
  );
}

// ---- Khách không đến ----

export function NoShowModal(props: ActionModalProps) {
  const time = props.lead.viewing?.viewingTime;
  return (
    <Modal open={props.open} onClose={props.onClose} width={580} icon="calendar" title="Khách không đến" description={`${props.lead.name}${time ? ` · buổi ${formatShort(time)}` : ""}`}>
      <NoShowForm {...props} />
    </Modal>
  );
}

function NoShowForm({ lead, ...rest }: FormProps) {
  const { busy, error, submit } = useSubmit(rest);
  const [next, setNext] = useState<"RESCHEDULE" | "CLOSE">("RESCHEDULE");
  const [time, setTime] = useState("");
  const viewing = lead.viewing;
  if (!viewing) return null;
  return (
    <ModalForm
      submitLabel={next === "CLOSE" ? "Ghi nhận không đến" : time ? `Hẹn lại ${formatShort(time)}` : "Chọn giờ hẹn lại"}
      busy={busy}
      disabled={next === "RESCHEDULE" && !time}
      error={error}
      onSubmit={() =>
        void submit(async () => {
          if (next === "CLOSE") {
            await recordAttendance(viewing.id, { outcome: "NO_SHOW", next: "CLOSE" });
            return "Đã ghi nhận khách không đến. Khách quay lại danh sách để tư vấn tiếp.";
          }
          if (new Date(time).getTime() < Date.now()) throw new Error("Giờ hẹn lại phải ở trong tương lai.");
          const { mail } = await recordAttendance(viewing.id, { outcome: "NO_SHOW", next: "RESCHEDULE", viewingTime: time });
          return withMail("Đã ghi nhận khách không đến và hẹn lại.", mail, "Khách đang được gửi thư báo giờ mới.");
        })
      }
    >
      <ChoiceTiles
        name="no-show"
        legend="Làm gì tiếp"
        columns="sm:grid-cols-2"
        value={next}
        onChange={setNext}
        options={[
          { value: "RESCHEDULE", label: "Hẹn lại giờ khác", description: lead.email ? "Khách nhận email báo giờ mới" : "Khách không có email, bạn gọi báo giờ mới", icon: "calendar" },
          { value: "CLOSE", label: "Chỉ ghi nhận không đến", description: "Khách vẫn còn để tư vấn tiếp", icon: "user" },
        ]}
      />
      {next === "RESCHEDULE" && <SlotPicker propertyId={viewing.propertyId} value={time} onChange={setTime} />}
    </ModalForm>
  );
}

// ---- Tạo hợp đồng đặt cọc ----

export function CreateContractModal(props: ActionModalProps) {
  return (
    <Modal open={props.open} onClose={props.onClose} width={600} icon="contract" title="Tạo hợp đồng đặt cọc" description={`Bên đặt cọc: ${props.lead.name}`}>
      <CreateContractForm {...props} />
    </Modal>
  );
}

const digits = (v: string) => v.replace(/\D/g, "");
const grouped = (v: string) => (v ? Number(v).toLocaleString("vi-VN") : "");

function CreateContractForm({ lead, ...rest }: FormProps) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit(rest);
  // Các căn khách đã đến xem (mỗi căn một dòng, buổi mới nhất trước)
  const attended = lead.viewings.filter((v) => v.status === "ATTENDED").filter((v, i, all) => all.findIndex((x) => x.propertyId === v.propertyId) === i);
  const [picked, setPicked] = useState(attended[0] ? String(attended[0].propertyId) : "");
  // Rỗng thì hợp đồng theo giá niêm yết
  const [agreed, setAgreed] = useState("");
  const [deposit, setDeposit] = useState("");

  const chosen = attended.find((v) => String(v.propertyId) === picked) ?? null;
  const listed = chosen?.propertyPrice != null ? Number(chosen.propertyPrice) : lead.property ? Number(lead.property.price) : 0;
  const price = Number(agreed) || listed;
  const suggested = Math.round(price * 0.1);
  const amount = Number(deposit) || suggested;
  const unavailable = chosen !== null && chosen.propertyStatus !== null && chosen.propertyStatus !== "AVAILABLE";
  const off = agreed && listed > 0 ? Math.round((price / listed - 1) * 100) : 0;

  return (
    <ModalForm
      submitLabel="Tạo hợp đồng"
      busyLabel="Đang tạo…"
      busy={busy}
      disabled={unavailable || amount < 1}
      dirty={agreed !== "" || deposit !== ""}
      error={error}
      onSubmit={() =>
        void submit(async () => {
          if (amount > price) throw new Error(agreed ? "Tiền đặt cọc không được lớn hơn giá thoả thuận." : "Tiền đặt cọc không được lớn hơn giá căn nhà.");
          const contract = await createContract(lead.id, amount, chosen?.propertyId, agreed ? Number(agreed) : undefined);
          router.push(`/admin/hop-dong/${contract.id}`);
          return "Đã tạo hợp đồng.";
        })
      }
    >
      {attended.length > 1 ? (
        <ChoiceTiles
          name="contract-property"
          legend="Căn khách muốn đặt cọc"
          required
          columns=""
          value={picked}
          onChange={(v) => {
            setPicked(v);
            setAgreed("");
          }}
          options={attended.map((v) => ({
            value: String(v.propertyId),
            label: v.propertyName ?? `Căn #${v.propertyId}`,
            description: [v.propertyPrice != null && formatVnd(v.propertyPrice), v.propertyStatus && v.propertyStatus !== "AVAILABLE" && PROPERTY_STATUS_LABELS[v.propertyStatus]].filter(Boolean).join(" · "),
            icon: "home" as const,
          }))}
        />
      ) : (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3.5 py-3">
          <div className="min-w-0">
            <p className="font-semibold text-slate-900">{chosen?.propertyName ?? lead.property?.name}</p>
            <p className="text-xs text-slate-500">Giá niêm yết</p>
          </div>
          <Money value={listed} />
        </div>
      )}
      {unavailable && <p className="rounded-xl bg-amber-100 px-3 py-2.5 text-[13px] text-amber-800">Căn này không còn mở bán, chọn căn khác hoặc nhờ quản lý kiểm tra.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <ModalField id="contract-agreed" label="Giá thoả thuận" optional hint="Bỏ trống thì theo giá niêm yết.">
          <input id="contract-agreed" inputMode="numeric" autoComplete="off" className={MODAL_INPUT} value={grouped(agreed)} onChange={(e) => setAgreed(digits(e.target.value))} placeholder={grouped(String(listed))} />
        </ModalField>
        <ModalField id="contract-deposit" label="Tiền đặt cọc" hint={`Gợi ý 10%: ${formatVnd(suggested)}`}>
          <input id="contract-deposit" inputMode="numeric" autoComplete="off" className={MODAL_INPUT} value={grouped(deposit)} onChange={(e) => setDeposit(digits(e.target.value))} placeholder={grouped(String(suggested))} />
        </ModalField>
      </div>
      {Math.abs(off) > 20 && (
        <p role="status" className="rounded-xl bg-amber-100 px-3 py-2.5 text-[13px] font-medium text-amber-800">
          Giá thoả thuận {off > 0 ? "cao" : "thấp"} hơn niêm yết {Math.abs(off)}%. Kiểm lại số 0 trước khi tạo.
        </p>
      )}
      <p className="flex items-baseline justify-between gap-3 border-t border-slate-200 pt-3 text-sm text-slate-600">
        Khách sẽ đặt cọc <span className="text-xl font-bold text-slate-900">{formatVnd(amount)}</span>
      </p>
    </ModalForm>
  );
}

// ---- Chuyển người phụ trách ----

export function ReassignModal(props: ActionModalProps) {
  const owner = props.lead.assignedUser?.name;
  return (
    <Modal open={props.open} onClose={props.onClose} width={540} icon="swap" title="Chuyển người phụ trách" description={`${props.lead.name}${owner ? ` · đang do ${owner} giữ` : " · chưa có người phụ trách"}`}>
      <ReassignForm {...props} />
    </Modal>
  );
}

function ReassignForm({ lead, ...rest }: FormProps) {
  const { busy, error, submit } = useSubmit(rest);
  const [options, setOptions] = useState<AssigneeOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    let active = true;
    getAssignees()
      .then((data) => { if (active) setOptions(data.filter((u) => u.active)); })
      .catch((e: unknown) => { if (active) setLoadError(e instanceof Error ? e.message : "Không tải được danh sách nhân viên"); });
    return () => { active = false; };
  }, []);

  return (
    <ModalForm
      submitLabel="Chuyển khách"
      busy={busy}
      disabled={!picked}
      dirty={reason !== ""}
      error={error ?? loadError}
      onSubmit={() =>
        void submit(async () => {
          await reassignLead(lead.id, Number(picked), reason.trim() || undefined);
          return "Đã cập nhật người phụ trách và hạn phản hồi.";
        })
      }
    >
      {!options && !loadError && <Skeleton className="h-56 rounded-xl" />}
      {options && (
        <div className="max-h-[19rem] overflow-y-auto overscroll-contain pr-1">
          <ChoiceTiles
            name="assignee"
            legend="Chuyển cho"
            required
            columns="sm:grid-cols-2"
            value={picked}
            onChange={setPicked}
            options={options
              .filter((u) => u.id !== lead.assignedUserId)
              .map((u) => {
                const paused = u.role === "SALE" && !u.acceptingLeads;
                return { value: String(u.id), label: u.name, description: u.role === "MANAGER" ? "Quản lý" : paused ? "Tạm ngừng nhận khách" : "Đang nhận khách", leading: <Avatar name={u.name} size="sm" />, disabled: paused };
              })}
          />
        </div>
      )}
      <ModalField id="reassign-reason" label="Lý do chuyển" optional>
        <input id="reassign-reason" maxLength={1000} className={MODAL_INPUT} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Khách muốn xem khu Thủ Đức" />
      </ModalField>
    </ModalForm>
  );
}

// ---- Ghi lần gọi chưa liên hệ được ----

const ATTEMPT_ICONS: Record<ContactAttemptResult, IconName> = { NO_ANSWER: "phoneOff", BUSY: "phone", CALL_BACK: "clock", WRONG_NUMBER: "close" };

export function ContactAttemptModal({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (result: ContactAttemptResult) => Promise<void> }) {
  return (
    <Modal open={open} onClose={onClose} width={480} icon="phone" title="Ghi lần gọi chưa gặp khách" description="Lưu vào lịch sử, không tự đóng hồ sơ hay đặt hạn gọi tiếp.">
      <ContactAttemptForm onClose={onClose} onSave={onSave} />
    </Modal>
  );
}

function ContactAttemptForm({ onClose, onSave }: { onClose: () => void; onSave: (result: ContactAttemptResult) => Promise<void> }) {
  const { busy, error, submit } = useSubmit({ onClose, onDone: () => {} });
  const [result, setResult] = useState<ContactAttemptResult | "">("");
  return (
    <ModalForm submitLabel="Lưu lần gọi" busy={busy} disabled={!result} error={error} onSubmit={() => void submit(async () => { if (result) await onSave(result); return ""; })}>
      <ChoiceTiles name="attempt" legend="Kết quả gọi" required columns="grid-cols-2" value={result} onChange={setResult} options={CONTACT_ATTEMPT_OPTIONS.map((o) => ({ value: o.value, label: o.label, icon: ATTEMPT_ICONS[o.value] }))} />
    </ModalForm>
  );
}
