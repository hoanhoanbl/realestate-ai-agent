"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, Button, ChoiceTiles, DataTable, Modal, MODAL_INPUT, ModalField, ModalForm, PageHeader, rowActionClass, type Column } from "@/components/ui";
import { formatDateTime, getDeliveryReview, resolveDelivery, type DeliveryReview } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { formatShort } from "@/lib/time";

const POLL_MS = 15000;

const ACTION_LABELS: Record<string, string> = {
  APPROVED: "Thư chốt lịch xem",
  RESCHEDULED: "Thư báo giờ xem mới",
  RESCHEDULE_REQUESTED: "Thư báo cần hẹn lại giờ",
  SIGNED_CONFIRM: "Thư xác nhận đã ký hợp đồng",
  ANALYZE: "AI phân tích cảm nhận",
  MANAGER_ALERT: "Báo quản lý về cảm nhận của khách",
  THANK_YOU: "Thư cảm ơn sau buổi xem",
};
const actionLabel = (row: DeliveryReview) => ACTION_LABELS[row.actionType] ?? `${row.workflow} ${row.actionType}`;

// Chọn "chưa gửi" thì chuyện gì xảy ra: chỉ luồng 5 tự chạy lại, các luồng khác nhân viên phải tự báo khách
const notSentHint = (row: DeliveryReview) => (row.workflow === "L5" ? "Hệ thống sẽ tự làm lại" : "Hệ thống không tự gửi lại, hãy gọi điện báo khách");

function subject(row: DeliveryReview): { label: string; href: string | null } {
  if (row.leadId) return { label: row.leadName ?? `Khách #${row.leadId}`, href: `/admin/leads/${row.leadId}` };
  if (row.entityType === "CONTRACT") return { label: `Hợp đồng #${row.entityId}`, href: `/admin/hop-dong/${row.entityId}` };
  return { label: `${row.entityType} #${row.entityId}`, href: null };
}

// Các lần gửi mất kết nối giữa chừng nên không biết khách đã nhận chưa. Hệ thống giữ lại, chờ quản lý kiểm tra.
export default function DeliveryReviewPage() {
  const session = useSession();
  const isManager = session?.user.role === "MANAGER";
  const [rows, setRows] = useState<DeliveryReview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // Giữ dòng lại sau khi đóng để popup còn nội dung trong lúc mờ dần
  const [active, setActive] = useState<DeliveryReview | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!isManager || open) return;
    let cancelled = false;
    function load() {
      getDeliveryReview()
        .then((data) => {
          if (cancelled) return;
          setRows(data);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!cancelled) setError(e instanceof Error ? e.message : "Không tải được danh sách.");
        });
    }
    const timer = window.setInterval(load, POLL_MS);
    load();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isManager, open, version]);

  if (session && !isManager) return <Alert tone="warning">Chỉ quản lý được đối soát các lần gửi.</Alert>;

  const review = (row: DeliveryReview) => (
    <button
      type="button"
      aria-label={`Đối soát ${actionLabel(row)}, ${subject(row).label}`}
      onClick={() => {
        setNotice(null);
        setActive(row);
        setOpen(true);
      }}
      className={rowActionClass()}
    >
      Đối soát
    </button>
  );

  const columns: Column<DeliveryReview>[] = [
    { key: "action", header: "Nội dung gửi", cell: (r) => <span className="font-semibold text-slate-900">{actionLabel(r)}</span> },
    { key: "subject", header: "Hồ sơ", cell: (r) => <Subject row={r} /> },
    { key: "time", header: "Lúc gửi", sort: (r) => r.attemptedAt, cell: (r) => <span title={formatDateTime(r.attemptedAt)}>{formatShort(r.attemptedAt)}</span> },
    { key: "reason", header: "Lý do", cell: (r) => <span className="text-slate-700 [overflow-wrap:anywhere]">{r.reason || "Lần gửi bị gián đoạn"}</span> },
    { key: "review", header: "Thao tác", hideHeader: true, align: "right", cell: review },
  ];

  return (
    <section>
      <PageHeader title="Cần đối soát" description="Các lần gửi chưa rõ kết quả. Hệ thống giữ lại để không gửi trùng cho khách." />
      <div className="mt-4 space-y-4">
        {error && (
          <div className="flex flex-wrap items-center gap-3">
            <Alert className="flex-1">{error}</Alert>
            <Button variant="secondary" onClick={() => setVersion((v) => v + 1)}>
              Thử lại
            </Button>
          </div>
        )}
        {notice && <Alert tone="success">{notice}</Alert>}
        <DataTable
          caption="Các lần gửi cần đối soát"
          columns={columns}
          rows={rows}
          failed={error !== null}
          rowKey={(r) => r.id}
          pageSize={20}
          unit="lần gửi"
          empty={{ icon: "checkCircle", title: "Không có lần gửi nào cần đối soát", description: "Mọi thư đều đã rõ kết quả." }}
        />
      </div>
      <Modal open={open} onClose={close} width={560} icon="mail" title="Đối soát lần gửi" description={active ? `${actionLabel(active)} · ${subject(active).label}` : undefined}>
        {active && (
          <ReviewForm
            key={active.id}
            row={active}
            onSaved={() => {
              close();
              setRows((list) => list?.filter((r) => r.id !== active.id) ?? null);
              setNotice(`Đã lưu kết quả đối soát: ${actionLabel(active)}, ${subject(active).label}.`);
            }}
          />
        )}
      </Modal>
    </section>
  );
}

function Subject({ row }: { row: DeliveryReview }) {
  const { label, href } = subject(row);
  if (!href) return <span className="text-slate-700">{label}</span>;
  return (
    <Link href={href} className="inline-flex min-h-11 items-center font-semibold text-brand-700 hover:underline sm:min-h-0">
      {label}
    </Link>
  );
}

function ReviewForm({ row, onSaved }: { row: DeliveryReview; onSaved: () => void }) {
  const [result, setResult] = useState<"delivered" | "not-delivered" | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      await resolveDelivery(row.id, result, note.trim());
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không lưu được kết quả đối soát.");
      setBusy(false);
    }
  }

  return (
    <ModalForm
      onSubmit={() => void save()}
      submitLabel="Lưu đối soát"
      busy={busy}
      disabled={!result || !note.trim()}
      dirty={note !== ""}
      error={error}
      status={!result ? "Chọn kết quả kiểm tra." : !note.trim() ? "Ghi căn cứ đối soát." : undefined}
    >
      <dl className="grid gap-x-4 gap-y-1.5 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-[auto_1fr]">
        <Info label="Gửi lúc">{formatDateTime(row.attemptedAt)}</Info>
        {row.recipientMasked && <Info label="Người nhận">{row.recipientMasked}</Info>}
        {row.metadata?.viewingTime && <Info label="Giờ xem">{formatDateTime(row.metadata.viewingTime)}</Info>}
        <Info label="Lý do">{row.reason || "Lần gửi bị gián đoạn"}</Info>
      </dl>
      <p className="text-[13px] text-slate-600">Mở mục Đã gửi của hộp thư hệ thống, hoặc hỏi khách, để biết thư đã tới hay chưa.</p>
      <ChoiceTiles
        name="delivery-result"
        legend="Kết quả kiểm tra"
        required
        columns="sm:grid-cols-2"
        value={result}
        onChange={setResult}
        options={[
          { value: "delivered", label: "Đã gửi thành công", description: "Đóng việc này, không gửi thêm", icon: "checkCircle" },
          { value: "not-delivered", label: "Chưa gửi được", description: notSentHint(row), icon: "close" },
        ]}
      />
      <ModalField id="delivery-note" label="Căn cứ đối soát" required>
        <input id="delivery-note" className={MODAL_INPUT} required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: thấy thư trong mục Đã gửi lúc 10:05" />
      </ModalField>
    </ModalForm>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="font-semibold text-slate-900">{label}</dt>
      <dd className="text-slate-700 [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}
