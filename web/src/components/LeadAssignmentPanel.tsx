"use client";

import { useId, useState, type FormEvent } from "react";
import { ReassignModal } from "@/components/LeadActionModals";
import { addLeadNote, formatDateTime, type LeadDetail } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { Alert, Avatar, Button, Icon, INPUT } from "@/components/ui";
import { formatShort } from "@/lib/time";

// "sau 1 phút", "sau 3 giờ": khoảng cách từ lúc nhận khách đến lần phản hồi đầu
function after(from: string, to: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000));
  if (minutes < 1) return "ngay";
  if (minutes < 60) return `sau ${minutes} phút`;
  if (minutes < 48 * 60) return `sau ${Math.round(minutes / 60)} giờ`;
  return `sau ${Math.round(minutes / 1440)} ngày`;
}

// Người phụ trách; quản lý bấm "Chuyển" để mở popup chuyển người
export function LeadOwner({ lead, onChanged }: { lead: LeadDetail; onChanged: () => void }) {
  const manager = useSession()?.user.role === "MANAGER";
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const name = lead.assignedUser?.name ?? (lead.assignedUserId ? `Nhân viên #${lead.assignedUserId}` : "Chưa phân công");
  const response = lead.firstResponseAt
    ? lead.assignedAt ? `phản hồi ${after(lead.assignedAt, lead.firstResponseAt)}` : `phản hồi ${formatShort(lead.firstResponseAt)}`
    : lead.responseDueAt ? `hạn phản hồi ${formatShort(lead.responseDueAt)}` : "chưa có hạn";

  return (
    <div className="py-2">
      <div className="flex items-center gap-3">
        <Avatar name={name} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">{name}</p>
          <p className="text-xs text-slate-500">
            {lead.assignedAt ? <span title={formatDateTime(lead.assignedAt)}>Nhận {formatShort(lead.assignedAt)} · </span> : null}
            {response}
          </p>
        </div>
        {manager && (
          <button type="button" onClick={() => setOpen(true)} className="min-h-11 shrink-0 rounded-lg bg-slate-100 px-3 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-200 sm:min-h-9">
            Chuyển
          </button>
        )}
      </div>
      {notice && <p role="status" className="mt-2 text-xs text-emerald-700">{notice}</p>}
      <ReassignModal
        lead={lead}
        open={open}
        onClose={() => setOpen(false)}
        onDone={(message) => {
          setNotice(message);
          onChanged();
        }}
      />
    </div>
  );
}

// Ô ghi chú kết quả liên hệ, đặt dưới dòng thời gian
export function LeadNoteForm({ lead, onChanged }: { lead: LeadDetail; onChanged: () => void }) {
  const session = useSession();
  const id = useId();
  const canNote = session?.user.role === "MANAGER" || session?.user.id === lead.assignedUserId;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !note.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await addLeadNote(lead.id, note.trim());
      setNote("");
      setNotice("Đã lưu ghi chú.");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không lưu được ghi chú");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-slate-200 bg-slate-50 px-3 py-2.5">
      {!canNote ? (
        <p className="py-2 text-xs text-slate-500">Người phụ trách và quản lý có thể ghi chú kết quả liên hệ.</p>
      ) : (
        <form onSubmit={save} className="flex items-end gap-2">
          <label htmlFor={`${id}-note`} className="sr-only">Ghi chú kết quả liên hệ</label>
          <textarea
            id={`${id}-note`}
            rows={1}
            maxLength={5000}
            required
            disabled={busy}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ghi chú sau khi gọi khách..."
            className={`${INPUT} max-h-28 min-h-11 resize-y`}
          />
          <Button type="submit" disabled={busy || !note.trim()}>
            <Icon name="arrowRight" className="h-4 w-4" />
            {busy ? "Đang lưu…" : "Lưu"}
          </Button>
        </form>
      )}
      {error && <Alert className="mt-2">{error}</Alert>}
      {notice && <p role="status" className="mt-1.5 text-xs text-emerald-700">{notice}</p>}
    </div>
  );
}
