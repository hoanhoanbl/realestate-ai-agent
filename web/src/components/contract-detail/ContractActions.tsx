"use client";

import { useState } from "react";
import ActionCard, { ACTION_MAIN, ACTION_SIDE } from "@/components/ActionCard";
import { ChoiceTiles, Icon, Modal, MODAL_INPUT, ModalField, ModalForm, useConfirm } from "@/components/ui";
import {
  approveContract,
  cancelContract,
  cancelSignedContract,
  formatVnd,
  markDepositReceived,
  redraftContract,
  rejectContract,
  SETTLEMENT_LABELS,
  type ContractDetail,
  type ContractSettlement,
} from "@/lib/api";
import { contractCode } from "@/lib/contract";
import { formatShort } from "@/lib/time";

// Thẻ việc cần làm của một hợp đồng. stuck: soạn quá 1 phút chưa xong, có thể n8n đang tắt
export default function ContractActions({ contract: c, isManager, stuck, onChanged }: { contract: ContractDetail; isManager: boolean; stuck: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Đã làm xong nhưng còn việc phải tự làm, ví dụ thư chưa tới khách
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const { ask, dialog } = useConfirm();

  function clearFeedback() {
    setError(null);
    setMessage(null);
    setWarning(null);
  }

  async function act(run: () => Promise<unknown>, okMessage: string) {
    setBusy(true);
    clearFeedback();
    try {
      await run();
      setMessage(okMessage);
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Thao tác thất bại.");
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    setBusy(true);
    clearFeedback();
    try {
      const { emailSent } = await approveContract(c.id);
      if (emailSent) setMessage("Đã duyệt và gửi link ký cho khách.");
      else setWarning("Đã duyệt nhưng chưa gửi được email cho khách. Bấm “Sao chép link ký” rồi gửi cho khách.");
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Thao tác thất bại.");
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    const ok = await ask({ title: "Huỷ hợp đồng này?", description: "Căn sẽ mở bán lại và khách quay về “Đã xem nhà”.", confirmLabel: "Huỷ hợp đồng", tone: "red", icon: "close" });
    if (ok) await act(() => cancelContract(c.id), "Đã huỷ hợp đồng. Khách về “Đã xem nhà”, căn mở bán lại.");
  }
  async function receive() {
    const ok = await ask({
      title: "Đã nhận đủ tiền cọc?",
      description: `${contractCode(c.id)} · ${c.lead?.name ?? ""}`,
      highlight: formatVnd(c.depositAmount),
      note: "Kiểm tra tài khoản trước khi xác nhận.",
      confirmLabel: "Đã nhận tiền",
      cancelLabel: "Chưa",
      tone: "green",
      icon: "cash",
    });
    if (ok) await act(() => markDepositReceived(c.id), "Đã ghi nhận đã nhận tiền cọc.");
  }
  async function copyLink() {
    clearFeedback();
    try {
      await navigator.clipboard.writeText(c.signUrl ?? "");
      setMessage("Đã sao chép link ký.");
    } catch {
      setError("Trình duyệt không cho sao chép. Bấm Mở rồi sao chép trên thanh địa chỉ.");
    }
  }

  const feedback = (
    <>
      {message && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{message}</p>}
      {warning && <p role="alert" className="mt-3 rounded-lg bg-amber-100 p-2 text-sm text-amber-900">{warning}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {dialog}
    </>
  );

  // Chờ duyệt: từ chối. Đã gửi khách mà chưa ký: rút lại. Cùng một API
  const sent = c.status === "SENT";
  const rejectModal = (
    <Modal
      open={rejecting}
      onClose={() => setRejecting(false)}
      width={520}
      tone="red"
      icon="close"
      title={`${sent ? "Rút" : "Từ chối"} hợp đồng ${contractCode(c.id)}`}
      description={`${sent ? "Link ký ngừng hoạt động. " : ""}Khách về lại “Đã xem nhà”, căn mở bán lại.`}
    >
      <RejectForm
        id={c.id}
        withdraw={sent}
        onClose={() => setRejecting(false)}
        onDone={(emailSent) => {
          clearFeedback();
          if (!sent) setMessage("Đã từ chối hợp đồng. Nhân viên đã được báo.");
          else if (emailSent) setMessage("Đã rút hợp đồng và báo khách qua email.");
          else setWarning("Đã rút hợp đồng nhưng chưa báo được khách qua email. Hãy gọi cho khách.");
          onChanged();
        }}
      />
    </Modal>
  );
  const cancelSigned = isManager && (
    <>
      <button type="button" disabled={busy} onClick={() => setCancelling(true)} className={`${ACTION_SIDE} mt-2 w-full`}>
        Huỷ hợp đồng đã ký
      </button>
      <Modal open={cancelling} onClose={() => setCancelling(false)} width={560} tone="red" icon="close" title={`Huỷ hợp đồng ${contractCode(c.id)}`} description="Khách về lại “Đã xem nhà”, căn mở bán lại. Bản đã ký vẫn được giữ.">
        <CancelSignedForm
          contract={c}
          onClose={() => setCancelling(false)}
          onDone={() => {
            clearFeedback();
            setMessage("Đã huỷ hợp đồng, căn mở bán lại. Hệ thống không gửi thư cho khách, hãy gọi báo khách.");
            onChanged();
          }}
        />
      </Modal>
    </>
  );

  if (c.status === "DRAFTING") {
    return (
      <ActionCard
        icon="sparkles"
        kicker={stuck ? "Việc cần làm" : "AI đang làm"}
        title={stuck ? "Soạn lâu hơn bình thường" : "Đang soạn hợp đồng"}
        hint={
          stuck
            ? "Đã hơn 1 phút chưa có bản nháp, có thể n8n đang tắt hoặc luồng 3 chưa Publish. Gọi soạn lại, hoặc huỷ để trả căn."
            : "n8n soạn và nhờ AI rà soát, thường mất khoảng 30 giây. Trang tự cập nhật."
        }
      >
        {stuck && (
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void act(() => redraftContract(c.id), "Đã gọi n8n soạn lại. Trang sẽ tự cập nhật.")} className={`${ACTION_MAIN} flex-1`}>
              {busy ? "Đang xử lý..." : "Soạn lại"}
            </button>
            <button type="button" disabled={busy} onClick={() => void cancel()} className={`${ACTION_SIDE} flex-1`}>
              Huỷ hợp đồng
            </button>
          </div>
        )}
        {feedback}
      </ActionCard>
    );
  }

  if (c.status === "PENDING_APPROVAL") {
    return (
      <ActionCard
        icon={isManager ? "sparkles" : "clock"}
        kicker={isManager ? "Việc cần làm" : "Đang chờ quản lý"}
        title={isManager ? "Duyệt để gửi khách ký" : "Chờ quản lý duyệt"}
        hint={isManager ? `Xem phần AI rà soát và toàn văn trước khi duyệt.${c.approvalDueAt ? ` Hạn duyệt: ${formatShort(c.approvalDueAt)}.` : ""}` : `Quản lý đã được báo qua email.${c.approvalDueAt ? ` Quá ${formatShort(c.approvalDueAt)} chưa duyệt thì hợp đồng tự đóng.` : ""}`}
      >
        {isManager && (
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void approve()} className={`${ACTION_MAIN} flex-[2]`}>
              <Icon name="check" className="h-4 w-4" />
              {busy ? "Đang xử lý..." : "Duyệt, gửi khách"}
            </button>
            <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={`${ACTION_SIDE} flex-1`}>
              Từ chối
            </button>
          </div>
        )}
        {feedback}
        {rejectModal}
      </ActionCard>
    );
  }

  if (c.status === "SENT") {
    return (
      <ActionCard icon="clock" kicker="Đang chờ khách" title="Đã gửi khách ký online" hint={`${c.expiresAt ? `Link ký có hiệu lực đến ${formatShort(c.expiresAt)}. ` : ""}Duyệt bởi ${c.approvedBy ?? "quản lý"}.`}>
        {c.signUrl && (
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => void copyLink()} className={`${ACTION_MAIN} flex-[2]`}>
              <Icon name="copy" className="h-4 w-4" />
              Sao chép link ký
            </button>
            <a href={c.signUrl} target="_blank" rel="noreferrer" className={`${ACTION_SIDE} flex-1`}>
              <Icon name="externalLink" className="h-4 w-4" />
              Mở
            </a>
          </div>
        )}
        {isManager && (
          <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={`${ACTION_SIDE} mt-2 w-full`}>
            Rút hợp đồng
          </button>
        )}
        {feedback}
        {rejectModal}
      </ActionCard>
    );
  }

  if (c.status === "SIGNED") {
    if (c.depositReceivedAt) {
      return (
        <ActionCard tone="done" icon="check" kicker="Không còn việc phải làm" title="Đã nhận tiền cọc" hint={`${formatVnd(c.depositAmount)}, lúc ${formatShort(c.depositReceivedAt)}${c.depositReceivedBy ? `, xác nhận bởi ${c.depositReceivedBy}` : ""}.`}>
          {cancelSigned}
          {feedback}
        </ActionCard>
      );
    }
    return (
      <ActionCard
        icon={isManager ? "sparkles" : "clock"}
        kicker={isManager ? "Việc cần làm" : "Đang chờ quản lý"}
        title={isManager ? "Xác nhận đã nhận tiền cọc" : "Chờ xác nhận tiền cọc"}
        hint={isManager ? `Khách đã ký${c.signedAt ? ` lúc ${formatShort(c.signedAt)}` : ""}, còn chờ tiền.` : `Quản lý xác nhận khi nhận đủ ${formatVnd(c.depositAmount)}.`}
      >
        {isManager && (
          <button type="button" disabled={busy} onClick={() => void receive()} className={`${ACTION_MAIN} mt-3 w-full`}>
            <Icon name="cash" className="h-4 w-4" />
            {busy ? "Đang lưu..." : "Đã nhận tiền cọc"}
          </button>
        )}
        {cancelSigned}
        {feedback}
      </ActionCard>
    );
  }

  if (c.status === "CANCELLED") {
    const refund = Number(c.refundAmount ?? 0);
    return (
      <ActionCard
        tone="off"
        icon="close"
        kicker="Đã huỷ sau khi ký"
        title={c.cancelReason ?? "Hợp đồng đã huỷ"}
        hint={`Huỷ bởi ${c.cancelledBy ?? "quản lý"}${c.cancelledAt ? ` lúc ${formatShort(c.cancelledAt)}` : ""}. Khách về “Đã xem nhà”, căn mở bán lại.`}
      >
        {c.settlement && (
          <dl className="mt-3 space-y-1 rounded-xl bg-white/15 p-3 text-[13px] text-white">
            <div className="flex justify-between gap-3">
              <dt>Tiền cọc</dt>
              <dd className="text-right font-semibold">{SETTLEMENT_LABELS[c.settlement]}</dd>
            </div>
            {refund > 0 && (
              <div className="flex justify-between gap-3">
                <dt>Trả lại khách</dt>
                <dd className="text-right font-semibold">{formatVnd(refund)}</dd>
              </div>
            )}
          </dl>
        )}
        {feedback}
      </ActionCard>
    );
  }

  return (
    <ActionCard tone="off" icon="close" kicker={c.status === "REJECTED" ? "Bị từ chối" : "Hết hạn"} title={c.rejectReason ?? (c.status === "REJECTED" ? "Hợp đồng bị từ chối" : "Hợp đồng hết hạn")} hint="Khách đã được đưa về “Đã xem nhà”, bạn có thể tạo hợp đồng mới ở hồ sơ khách.">
      {feedback}
    </ActionCard>
  );
}

function RejectForm({ id, withdraw, onClose, onDone }: { id: number; withdraw: boolean; onClose: () => void; onDone: (emailSent?: boolean) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const { emailSent } = await rejectContract(id, reason.trim());
      onClose();
      onDone(emailSent);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Thao tác thất bại.");
      setBusy(false);
    }
  }
  return (
    <ModalForm tone="red" submitLabel={withdraw ? "Rút hợp đồng" : "Từ chối hợp đồng"} busy={busy} disabled={!reason.trim()} dirty={reason !== ""} error={error} onSubmit={() => void save()}>
      <ModalField id="reject-reason" label={withdraw ? "Lý do rút" : "Lý do từ chối"} required hint="Nhân viên lập hợp đồng sẽ nhận được lý do này.">
        <textarea id="reject-reason" rows={4} maxLength={300} className={MODAL_INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
      </ModalField>
    </ModalForm>
  );
}

const digits = (v: string) => v.replace(/\D/g, "");

// Huỷ sau khi ký: chọn cách xử lý tiền cọc theo Điều 4. Backend kiểm lại toàn bộ và tự tính tiền bồi thường
function CancelSignedForm({ contract: c, onClose, onDone }: { contract: ContractDetail; onClose: () => void; onDone: () => void }) {
  const deposit = Number(c.depositAmount);
  const received = c.depositReceivedAt !== null;
  const [settlement, setSettlement] = useState<ContractSettlement | "">(received ? "" : "NOT_RECEIVED");
  const [refund, setRefund] = useState(String(deposit));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = Number(refund);
  const refundError = settlement === "REFUNDED" && (amount < 1 || amount > deposit) ? `Nhập từ 1 đ đến ${formatVnd(deposit)}.` : undefined;

  async function save() {
    if (!settlement) return;
    setBusy(true);
    setError(null);
    try {
      await cancelSignedContract(c.id, { settlement, reason: reason.trim(), ...(settlement === "REFUNDED" && { refundAmount: amount }) });
      onClose();
      onDone();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Thao tác thất bại.");
      setBusy(false);
    }
  }

  return (
    <ModalForm tone="red" submitLabel="Huỷ hợp đồng" busy={busy} disabled={!settlement || !!refundError || !reason.trim()} dirty={reason !== ""} error={error} onSubmit={() => void save()}>
      {received ? (
        <ChoiceTiles
          name="settlement"
          legend={`Xử lý tiền cọc ${formatVnd(deposit)}`}
          required
          columns=""
          value={settlement}
          onChange={setSettlement}
          options={[
            { value: "FORFEITED", label: SETTLEMENT_LABELS.FORFEITED, description: "Khách từ chối mua, không trả lại tiền cọc." },
            { value: "REFUNDED", label: SETTLEMENT_LABELS.REFUNDED, description: "Hai bên thoả thuận, trả lại một phần hoặc toàn bộ." },
            { value: "COMPENSATED", label: SETTLEMENT_LABELS.COMPENSATED, description: `Bên bán từ chối bán, trả khách ${formatVnd(deposit * 2)} (gấp đôi tiền cọc).` },
          ]}
        />
      ) : (
        <p className="rounded-xl bg-slate-50 px-3.5 py-3 text-sm text-slate-700">Chưa xác nhận nhận tiền cọc nên không có tiền phải trả lại khách.</p>
      )}
      {settlement === "REFUNDED" && (
        <ModalField id="cancel-refund" label="Số tiền hoàn cho khách (đ)" required error={refundError}>
          <input
            id="cancel-refund"
            inputMode="numeric"
            autoComplete="off"
            className={MODAL_INPUT}
            aria-invalid={!!refundError}
            aria-describedby={refundError ? "cancel-refund-error" : undefined}
            value={refund ? Number(refund).toLocaleString("vi-VN") : ""}
            onChange={(e) => setRefund(digits(e.target.value))}
          />
        </ModalField>
      )}
      <ModalField id="cancel-reason" label="Lý do huỷ" required hint="Ghi vào lịch sử khách và báo cho nhân viên phụ trách.">
        <textarea id="cancel-reason" rows={3} maxLength={300} aria-describedby="cancel-reason-hint" className={MODAL_INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
      </ModalField>
    </ModalForm>
  );
}
