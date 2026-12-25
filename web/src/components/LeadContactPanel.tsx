"use client";

import { useId, useRef, useState } from "react";
import { ContactAttemptModal } from "@/components/LeadActionModals";
import { Icon } from "@/components/ui";
import { useSession } from "@/lib/auth";
import { markLeadContacted, recordLeadContactAttempt, type ContactAttemptResult, type LeadDetail } from "@/lib/api";
import { formatShort } from "@/lib/time";

interface Props {
  leadId: number;
  // Trong phiên của người đang phụ trách; chuyển sale hoặc mở lại khách thì về null
  sessionContactedAt: string | null;
  // Lần đầu tiên liên hệ được, giữ làm lịch sử
  firstContactedAt: string | null;
  canEdit: boolean;
  onMarkContacted: () => Promise<{ sessionContactedAt: string }>;
  onRecordAttempt: (result: ContactAttemptResult) => Promise<unknown>;
}

const BUTTON = "min-h-11 rounded-lg px-3 text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9";

export default function LeadContactPanel(props: Props) {
  // Changing customer resets the form and feedback, including an in-flight action's UI.
  return <ContactPanel key={props.leadId} {...props} />;
}

export function LeadContactSection({ lead, onChanged }: { lead: LeadDetail; onChanged: () => void }) {
  const session = useSession();
  const canEdit = lead.status !== "LOST" && lead.status !== "SIGNED" &&
    (session?.user.role === "MANAGER" || session?.user.id === lead.assignedUserId);
  return (
    <div>
      <LeadContactPanel
        key={`${lead.id}:${lead.assignedUserId}:${lead.assignedAt}`}
        leadId={lead.id}
        sessionContactedAt={lead.sessionContactedAt}
        firstContactedAt={lead.contactedAt ?? null}
        canEdit={canEdit}
        onMarkContacted={async () => {
          const saved = await markLeadContacted(lead.id);
          onChanged();
          return { sessionContactedAt: saved.sessionContactedAt };
        }}
        onRecordAttempt={async result => {
          await recordLeadContactAttempt(lead.id, result);
          onChanged();
        }}
      />
    </div>
  );
}

function ContactPanel({ sessionContactedAt, firstContactedAt, canEdit, onMarkContacted, onRecordAttempt }: Props) {
  const id = useId();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [savedContactAt, setSavedContactAt] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const reachedAt = sessionContactedAt ?? savedContactAt;

  async function markContacted() {
    // Ref also stops a second click before React has rendered disabled buttons.
    if (inFlight.current || !canEdit || reachedAt) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await onMarkContacted();
      setSavedContactAt(response.sessionContactedAt);
      setMessage("Đã ghi nhận liên hệ được với khách.");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Chưa lưu được kết quả liên hệ. Vui lòng thử lại.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} aria-busy={busy} className="ld-row !items-start">
      <Icon name="phone" className="mt-1 h-[18px] w-[18px] shrink-0 text-brand-700" />
      <div className="min-w-0 flex-1">
        <h3 id={`${id}-title`} className="text-xs text-slate-500">Liên hệ</h3>
        <p className="font-semibold text-slate-900">
          {reachedAt ? <>Đã liên hệ được, <time dateTime={reachedAt}>{formatShort(reachedAt)}</time></> : "Chưa ghi nhận gọi được"}
        </p>
        {!reachedAt && firstContactedAt && (
          <p className="mt-0.5 text-xs text-slate-600">
            Lần đầu liên hệ được: <time dateTime={firstContactedAt}>{formatShort(firstContactedAt)}</time>, trước khi khách được giao lại.
          </p>
        )}
        {canEdit ? (
          <>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {!reachedAt && (
                <button type="button" title="Chỉ ghi nhận khi đã nói chuyện được với khách" disabled={busy} onClick={() => void markContacted()} className={`${BUTTON} bg-emerald-600 text-white hover:bg-emerald-700`}>
                  {busy ? "Đang lưu…" : "Đã liên hệ được"}
                </button>
              )}
              <button type="button" onClick={() => setOpen(true)} className={`${BUTTON} bg-slate-100 text-slate-700 hover:bg-slate-200`}>
                Ghi lần gọi
              </button>
            </div>
            <ContactAttemptModal
              open={open}
              onClose={() => setOpen(false)}
              onSave={async (result) => {
                await onRecordAttempt(result);
                setError(null);
                setMessage("Đã ghi lần gọi. Thao tác này không đánh dấu khách đã liên hệ được.");
              }}
            />
          </>
        ) : (
          <p className="mt-1 text-xs text-slate-500">Người phụ trách hoặc quản lý có thể ghi nhận liên hệ cho hồ sơ đang mở.</p>
        )}
        {message && <p role="status" className="mt-1.5 text-xs text-emerald-700">{message}</p>}
        {error && <p role="alert" className="mt-1.5 break-words text-xs text-red-700">{error}</p>}
      </div>
    </section>
  );
}
