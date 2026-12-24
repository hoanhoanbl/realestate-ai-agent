"use client";

import { useState } from "react";
import ActionCard, { ACTION_MAIN, ACTION_SIDE } from "@/components/ActionCard";
import { Icon, Modal, MODAL_INPUT, ModalField, ModalForm, useConfirm } from "@/components/ui";
import { approveContract, cancelContract, formatVnd, markDepositReceived, redraftContract, rejectContract, type ContractDetail } from "@/lib/api";
import { contractCode } from "@/lib/contract";
import { formatShort } from "@/lib/time";

// Thẻ việc cần làm của một hợp đồng. stuck: soạn quá 1 phút chưa xong, có thể n8n đang tắt
export default function ContractActions({ contract: c, isManager, stuck, onChanged }: { contract: ContractDetail; isManager: boolean; stuck: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const { ask, dialog } = useConfirm();

  async function act(run: () => Promise<unknown>, okMessage: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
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
    setError(null);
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
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {dialog}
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
        hint={isManager ? "Xem phần AI rà soát và toàn văn trước khi duyệt." : "Chỉ quản lý được duyệt hợp đồng. Quản lý đã nhận email có nút duyệt."}
      >
        {isManager && (
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void act(() => approveContract(c.id), "Đã duyệt. n8n đã gửi hợp đồng cho khách ký.")} className={`${ACTION_MAIN} flex-[2]`}>
              <Icon name="check" className="h-4 w-4" />
              {busy ? "Đang xử lý..." : "Duyệt, gửi khách"}
            </button>
            <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={`${ACTION_SIDE} flex-1`}>
              Từ chối
            </button>
          </div>
        )}
        {feedback}
        <Modal open={rejecting} onClose={() => setRejecting(false)} width={520} tone="red" icon="close" title={`Từ chối hợp đồng ${contractCode(c.id)}`} description="Khách về lại “Đã xem nhà”, căn mở bán lại.">
          <RejectForm
            id={c.id}
            onClose={() => setRejecting(false)}
            onDone={() => {
              setMessage("Đã từ chối hợp đồng. Nhân viên đã được báo.");
              onChanged();
            }}
          />
        </Modal>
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
        {feedback}
      </ActionCard>
    );
  }

  if (c.status === "SIGNED") {
    if (c.depositReceivedAt) {
      return (
        <ActionCard tone="done" icon="check" kicker="Không còn việc phải làm" title="Đã nhận tiền cọc" hint={`${formatVnd(c.depositAmount)}, lúc ${formatShort(c.depositReceivedAt)}${c.depositReceivedBy ? `, xác nhận bởi ${c.depositReceivedBy}` : ""}.`}>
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

function RejectForm({ id, onClose, onDone }: { id: number; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await rejectContract(id, reason.trim());
      onClose();
      onDone();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Thao tác thất bại.");
      setBusy(false);
    }
  }
  return (
    <ModalForm tone="red" submitLabel="Từ chối hợp đồng" busy={busy} disabled={!reason.trim()} dirty={reason !== ""} error={error} onSubmit={() => void save()}>
      <ModalField id="reject-reason" label="Lý do từ chối" required hint="Nhân viên lập hợp đồng sẽ nhận được lý do này.">
        <textarea id="reject-reason" rows={4} maxLength={300} className={MODAL_INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
      </ModalField>
    </ModalForm>
  );
}
