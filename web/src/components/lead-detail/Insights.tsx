import Link from "next/link";
import ContractStatusBadge from "@/components/ContractStatusBadge";
import FeedbackWorkPanel from "@/components/FeedbackWorkPanel";
import { ScoreRing } from "@/components/LeadCells";
import LevelBadge from "@/components/LevelBadge";
import { Icon, Money, PanelTitle as Head, rowActionClass, Stars, type IconName } from "@/components/ui";
import { formatDateTime, type ContractDetail, type Feedback, type LeadDetail } from "@/lib/api";
import { contractCode } from "@/lib/contract";
import { formatShort } from "@/lib/time";

function Chip({ ok, icon, label }: { ok: boolean; icon: IconName; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold ${ok ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
      <Icon name={icon} className="h-3.5 w-3.5" />
      {label}
    </span>
  );
}

function AiPanel({ lead }: { lead: LeadDetail }) {
  const sent = (v: boolean | null, yes: string, no: string) => (v ? yes : v === null ? `${no} (chưa rõ)` : no);
  return (
    <section aria-label="AI đánh giá" className="adm-panel ld-card">
      <Head icon="sparkles" title="AI đánh giá">
        <LevelBadge level={lead.level} />
      </Head>
      {lead.score === null ? (
        <p className="text-sm text-slate-500">Chưa chấm điểm.</p>
      ) : (
        <div className="flex items-center gap-3.5">
          <ScoreRing score={lead.score} level={lead.level} size="lg" />
          <p className="min-w-0 text-[13px] text-slate-700">{lead.reason ?? "–"}</p>
        </div>
      )}
      {lead.aiReply && (
        <details className="text-[13px]">
          <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-brand-700 sm:min-h-0 sm:py-0">Xem email AI soạn</summary>
          <p className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-line rounded-xl bg-slate-50 p-3 text-slate-600">{lead.aiReply}</p>
        </details>
      )}
      {lead.automationStatus === "FAILED" && lead.automationError && (
        <p className="rounded-xl bg-rose-50 p-2.5 text-xs text-rose-700">{lead.automationError}</p>
      )}
      <div className="mt-auto flex flex-wrap gap-1.5">
        <Chip ok={!!lead.emailSent} icon="mail" label={sent(lead.emailSent, "Đã gửi email", "Chưa gửi email")} />
        <Chip ok={!!lead.staffNotified} icon="bell" label={sent(lead.staffNotified, "Đã báo sale", "Chưa báo sale")} />
        <Chip
          ok={lead.automationStatus === "COMPLETED"}
          icon={lead.automationStatus === "FAILED" ? "alert" : lead.automationStatus === "PENDING" ? "clock" : "check"}
          label={lead.automationStatus === "COMPLETED" ? "Tự động xong" : lead.automationStatus === "FAILED" ? "Tự động lỗi" : "Đang xử lý"}
        />
      </div>
    </section>
  );
}

const SENTIMENT: Record<string, string> = { POSITIVE: "tích cực", NEUTRAL: "trung tính", NEGATIVE: "tiêu cực" };
const INTEREST: Record<string, string> = { DEPOSIT: "Muốn đặt cọc", OTHER: "Muốn xem căn khác", NONE: "Không còn nhu cầu" };

function FeedbackPanel({ lead, feedback, onChanged }: { lead: LeadDetail; feedback: Feedback; onChanged: () => void }) {
  const rating = feedback.rating ?? 0;
  return (
    <section aria-label="Cảm nhận của khách" className="adm-panel ld-card">
      <Head icon="star" title="Cảm nhận">
        {feedback.submittedAt && <span className="text-xs text-slate-500" title={formatDateTime(feedback.submittedAt)}>{formatShort(feedback.submittedAt)}</span>}
      </Head>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <Stars value={rating} />
        <b className="text-sm text-slate-900">{INTEREST[feedback.interest ?? "NONE"]}</b>
      </div>
      {feedback.comment && <p title={feedback.comment} className="line-clamp-2 border-l-[3px] border-slate-200 pl-2.5 text-sm text-slate-800 [overflow-wrap:anywhere]">{feedback.comment}</p>}
      {feedback.aiSummary ? (
        <div className="rounded-xl bg-blue-50 p-2.5 text-xs text-slate-700">
          <p className="line-clamp-2" title={feedback.aiSummary}><b>AI tóm tắt{feedback.aiSentiment ? ` (${SENTIMENT[feedback.aiSentiment] ?? "chưa rõ"})` : ""}:</b> {feedback.aiSummary}</p>
          {feedback.aiNextAction && <p className="mt-1 line-clamp-2" title={feedback.aiNextAction}><b>Gợi ý:</b> {feedback.aiNextAction}</p>}
        </div>
      ) : (
        <p className="text-xs text-slate-500">AI đang phân tích...</p>
      )}
      <div className="mt-auto">
        <FeedbackWorkPanel key={`${lead.id}:${lead.assignedUserId}`} leadId={lead.id} ownerId={lead.assignedUserId} onChanged={onChanged} />
      </div>
    </section>
  );
}

function ContractPanel({ contract }: { contract: ContractDetail }) {
  const listed = Number(contract.property?.price ?? contract.propertyPrice);
  const agreed = contract.agreedPrice != null ? Number(contract.agreedPrice) : null;
  // Giá thoả thuận lệch quá 50% giá niêm yết thì nhắc xem lại, không chặn
  const odd = agreed !== null && listed > 0 && (agreed > listed * 1.5 || agreed < listed * 0.5);
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 py-1.5">
      <span className="text-xs text-slate-500">{label}</span>
      {value}
    </div>
  );
  return (
    <section aria-label="Hợp đồng đặt cọc" className="adm-panel ld-card">
      <Head icon="contract" title={contractCode(contract.id)}>
        <ContractStatusBadge status={contract.status} />
      </Head>
      <div>
        {row("Tiền cọc", <span className="[&>span]:text-xl"><Money value={contract.depositAmount} /></span>)}
        {agreed !== null && row("Giá thoả thuận", <Money value={agreed} />)}
        {listed > 0 && row("Giá niêm yết", <Money value={listed} />)}
      </div>
      <p className="text-xs text-slate-500">
        Tạo {formatShort(contract.createdAt)}
        {contract.signedAt ? `, ký ${formatShort(contract.signedAt)}` : ""}
      </p>
      {odd && (
        <p className="rounded-xl bg-amber-100 p-2.5 text-xs font-medium text-amber-800">
          Giá thoả thuận {agreed > listed ? "cao" : "thấp"} hơn nhiều so với giá niêm yết. Nên kiểm lại.
        </p>
      )}
      <div className="mt-auto flex gap-1.5">
        <Link href={`/admin/hop-dong/${contract.id}`} className={`${rowActionClass()} flex-1`}>
          <Icon name="eye" className="h-4 w-4" /> Xem
        </Link>
        {contract.status === "SIGNED" && (
          <Link href={`/admin/hop-dong/${contract.id}/in`} target="_blank" className={`${rowActionClass()} flex-1`}>
            <Icon name="printer" className="h-4 w-4" /> In
          </Link>
        )}
      </div>
    </section>
  );
}

export default function Insights({ lead, feedback, contract, onChanged }: { lead: LeadDetail; feedback: Feedback | null; contract: ContractDetail | null; onChanged: () => void }) {
  return (
    <div className="ld-insights">
      <AiPanel lead={lead} />
      {feedback?.submittedAt && <FeedbackPanel lead={lead} feedback={feedback} onChanged={onChanged} />}
      {contract && <ContractPanel contract={contract} />}
    </div>
  );
}
