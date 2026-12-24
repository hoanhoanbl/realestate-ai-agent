"use client";

import { useEffect, useState } from "react";
import { ChoiceTiles, Icon, Modal, MODAL_INPUT, ModalField, ModalForm } from "@/components/ui";
import { getFeedbackAlertReview, resolveFeedbackAlert, type FeedbackAlertReview } from "@/lib/api";

const message = (e: unknown) => (e instanceof Error ? e.message : "Không xử lý được yêu cầu");

// Thông báo cần đối soát (chỉ quản lý): lần gửi chưa rõ kết quả, hệ thống giữ lại để không gửi trùng.
// Không có gì để đối soát thì không hiện.
export default function AlertReview() {
  const [rows, setRows] = useState<FeedbackAlertReview[]>([]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    getFeedbackAlertReview()
      .then((r) => {
        if (active) {
          setRows(r);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [revision]);

  const current = rows[0];
  if (error) return <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700 ring-1 ring-red-200">{error}</p>;
  if (!current && !open) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 w-full items-center gap-3 rounded-2xl bg-amber-100 px-4 py-2 text-left text-sm font-semibold text-amber-800 ring-1 ring-amber-200 transition hover:ring-amber-300">
        <Icon name="alert" className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1">{rows.length} thông báo cần đối soát trước khi gửi tiếp</span>
        <Icon name="chevronRight" className="h-4 w-4 shrink-0" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} width={560} icon="bell" title="Thông báo cần đối soát" description={current ? `Còn ${rows.length} thông báo` : "Đã đối soát hết"}>
        {current ? (
          <ReviewForm
            key={current.id}
            row={current}
            onSaved={() => {
              if (rows.length === 1) setOpen(false);
              setRows((list) => list.filter((r) => r.id !== current.id));
              setRevision((v) => v + 1);
            }}
          />
        ) : (
          <p className="p-5 text-sm text-slate-600">Không còn thông báo nào cần đối soát.</p>
        )}
      </Modal>
    </>
  );
}

function ReviewForm({ row, onSaved }: { row: FeedbackAlertReview; onSaved: () => void }) {
  const [delivered, setDelivered] = useState<"yes" | "no" | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!delivered) return setError("Vui lòng chọn kết quả kiểm tra.");
    setBusy(true);
    setError(null);
    try {
      await resolveFeedbackAlert(row.id, delivered === "yes", note);
      onSaved();
    } catch (e: unknown) {
      setError(message(e));
      setBusy(false);
    }
  }

  return (
    <ModalForm onSubmit={() => void save()} submitLabel="Lưu đối soát" busy={busy} dirty={note !== ""} error={error}>
      <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700 [overflow-wrap:anywhere]">
        <b className="block font-semibold text-slate-900">
          Thông báo #{row.id}, việc #{row.workId} ({row.kind})
        </b>
        {row.error || "Lần gửi bị gián đoạn"}
      </p>
      <p className="text-[13px] text-slate-600">Kiểm tra lịch sử gửi trên nhà cung cấp trước khi xác nhận. Hệ thống đang giữ lần gửi này để tránh gửi trùng.</p>
      <ChoiceTiles
        name="alert-delivered"
        legend="Kết quả kiểm tra"
        required
        columns="sm:grid-cols-2"
        value={delivered}
        onChange={setDelivered}
        options={[
          { value: "yes", label: "Đã gửi thành công", icon: "checkCircle" },
          { value: "no", label: "Chưa gửi, cho phép thử lại", icon: "history" },
        ]}
      />
      <ModalField id="alert-note" label="Bằng chứng hoặc lý do" required>
        <input id="alert-note" className={MODAL_INPUT} required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </ModalField>
    </ModalForm>
  );
}
