"use client";

import { useEffect, useState } from "react";
import WorkModal, { workClosed } from "@/components/feedback/WorkModal";
import { rowActionClass } from "@/components/ui";
import { FEEDBACK_WORK_OUTCOMES, formatDateTime, getFeedbackWork, type FeedbackWork } from "@/lib/api";
import { useSession } from "@/lib/auth";

const states = { PENDING: "Chưa xử lý", IN_PROGRESS: "Đang xử lý", COMPLETED: "Hoàn tất" };

function WorkCard({ work, onSaved }: { work: FeedbackWork; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const closed = workClosed(work);
  return (
    <article className="min-w-0 rounded-xl bg-slate-50 px-3 py-2 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap justify-between gap-2">
        <span className="text-sm font-semibold text-slate-900">Việc #{work.id}</span>
        <span className={work.overdue ? "text-sm font-semibold text-red-700" : "text-sm text-slate-600"}>
          {work.overdue ? "Quá hạn · " : ""}
          {states[work.status]}
        </span>
      </div>
      {!closed && (
        <p className="mt-1 text-sm text-slate-600">
          Sale: {work.assignedUserName ?? "Chưa phân công"} · Hạn: {formatDateTime(work.dueAt)}
        </p>
      )}
      {!closed && (
        <button type="button" className={`${rowActionClass("main")} mt-2.5 w-full sm:w-auto`} onClick={() => setEditing(true)}>
          Ghi kết quả liên hệ
        </button>
      )}
      <WorkModal work={work} open={editing && !closed} onClose={() => setEditing(false)} onSaved={onSaved} />
      {work.history.length > 0 && (
        <details className="mt-1 text-sm">
          <summary className="min-h-11 cursor-pointer py-2.5 text-slate-700 sm:min-h-0 sm:py-0">Lịch sử xử lý ({work.history.length})</summary>
          <ol className="mt-2 space-y-3 border-l border-slate-200 pl-3">
            {work.history.map((h) => (
              <li key={h.id}>
                <p className="font-medium">
                  {FEEDBACK_WORK_OUTCOMES[h.outcome] ?? h.outcome} · {h.actorName}
                </p>
                <p className="text-xs text-slate-500">{formatDateTime(h.createdAt)}</p>
                <p className="whitespace-pre-wrap">{h.note}</p>
                {h.nextDueAt && <p>Gọi tiếp: {formatDateTime(h.nextDueAt)}</p>}
                {h.nextViewingId && <p>Đã tạo buổi xem #{h.nextViewingId}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </article>
  );
}

// Việc theo dõi sau phản hồi của một khách, nằm trong thẻ Cảm nhận ở trang chi tiết khách.
// Danh sách của mọi khách ở trang Theo dõi phản hồi (components/feedback/FeedbackBoard.tsx).
export default function FeedbackWorkPanel({ leadId, ownerId, onChanged }: { leadId: number; ownerId: number | null; onChanged?: () => void }) {
  const session = useSession();
  const allowed = !!session && (session.user.role === "MANAGER" || session.user.id === ownerId);
  const [revision, setRevision] = useState(0);
  const [rows, setRows] = useState<FeedbackWork[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    const load = () =>
      getFeedbackWork("ALL", leadId)
        .then((r) => {
          if (active) {
            setRows(r);
            setError(null);
          }
        })
        .catch((e: unknown) => {
          if (active) setError(e instanceof Error ? e.message : "Không xử lý được yêu cầu");
        });
    void load();
    const timer = setInterval(load, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [allowed, leadId, revision, session?.user.id]);

  if (!allowed) return null;
  if (!rows?.length) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null;
  return (
    <div className="grid gap-2">
      {/* Lỗi tải lại chỉ báo thêm, không gỡ danh sách: sale có thể đang gõ dở trong hộp thoại */}
      {error && <p role="alert" className="text-sm text-red-700">Chưa cập nhật được danh sách: {error}</p>}
      {rows.map((w) => (
        <WorkCard
          key={`${w.id}:${w.version}`}
          work={w}
          onSaved={() => {
            setRevision((v) => v + 1);
            onChanged?.();
          }}
        />
      ))}
    </div>
  );
}
