import Link from "next/link";
import ContractStatusBadge from "@/components/ContractStatusBadge";
import { buttonClass, Icon, type IconName } from "@/components/ui";
import type { ContractDetail, LeadEvent } from "@/lib/api";
import { contractCode } from "@/lib/contract";
import { formatShort } from "@/lib/time";

const STEPS: { label: string; icon: IconName }[] = [
  { label: "Soạn thảo", icon: "sparkles" },
  { label: "Quản lý duyệt", icon: "shield" },
  { label: "Khách ký", icon: "sign" },
  { label: "Nhận tiền cọc", icon: "cash" },
];

// Hợp đồng không lưu giờ soạn xong và giờ duyệt, nên đọc từ lịch sử của khách
function eventTime(events: LeadEvent[], type: string, id: number): string | null {
  const mine = new RegExp(`#${id}(?!\\d)`);
  const found = events.filter((e) => e.type === type && mine.test(e.note ?? "")).map((e) => e.createdAt).sort();
  return found[found.length - 1] ?? null;
}

export default function ContractHero({ contract, events }: { contract: ContractDetail; events: LeadEvent[] }) {
  const c = contract;
  const stopped = c.status === "REJECTED" || c.status === "EXPIRED" || c.status === "CANCELLED";
  const sentAt = eventTime(events, "CONTRACT_SENT", c.id);
  // Dừng trước khi ký: nhìn đã có người duyệt, đã soạn xong chưa để biết dừng ở bước nào
  const stoppedAt = c.approvedBy ? 2 : c.content ? 1 : 0;
  const done = {
    DRAFTING: 0,
    PENDING_APPROVAL: 1,
    SENT: 2,
    SIGNED: c.depositReceivedAt ? 4 : 3,
    CANCELLED: c.depositReceivedAt ? 4 : 3,
    REJECTED: stoppedAt,
    EXPIRED: stoppedAt,
  }[c.status];
  const times = [eventTime(events, "CONTRACT_DRAFTED", c.id) ?? c.createdAt, sentAt, c.signedAt, c.depositReceivedAt];
  return (
    <header className="adm-panel ld-hero">
      <div className="flex min-w-0 items-center gap-4">
        <span aria-hidden className="grid h-[58px] w-[58px] shrink-0 place-items-center rounded-[18px] bg-gradient-to-br from-[#3b82f6] to-[#1d4ed8] text-white">
          <Icon name="contract" className="h-7 w-7" />
        </span>
        <div className="min-w-0">
          <h1 className="text-[21px] font-bold leading-tight tracking-tight text-slate-900">{contractCode(c.id)}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-slate-600 [overflow-wrap:anywhere]">{c.lead?.name}</span>
            <ContractStatusBadge status={c.status} />
          </div>
        </div>
      </div>
      <ol className="ld-steps ct-steps" aria-label="Tiến độ của hợp đồng">
        <li aria-hidden className="ld-rail">
          <span style={{ transform: `scaleX(${Math.min(1, done / (STEPS.length - 1))})` }} />
        </li>
        {STEPS.map((step, i) => {
          const passed = i < done;
          const current = i === done;
          const state = passed ? (done === STEPS.length && i === done - 1 ? "end" : "done") : current ? (stopped ? "lost" : "now") : "todo";
          const time = times[i];
          return (
            <li key={step.label} data-state={state} aria-current={current ? "step" : undefined}>
              <i>
                <Icon name={state === "done" ? "check" : state === "lost" ? "close" : step.icon} className="h-[18px] w-[18px]" />
              </i>
              <b>{step.label}</b>
              <small>{passed ? (time ? formatShort(time) : "Đã xong") : current ? (stopped ? (c.status === "EXPIRED" ? "Hết hạn" : "Đã dừng") : "Đang chờ") : "–"}</small>
            </li>
          );
        })}
      </ol>
      <div className="ld-cta">
        {c.lead && (
          <Link href={`/admin/leads/${c.lead.id}`} className={buttonClass("secondary")}>
            <Icon name="user" className="h-4 w-4" />
            Hồ sơ khách
          </Link>
        )}
        {c.content && (
          <Link href={`/admin/hop-dong/${c.id}/in`} target="_blank" className={buttonClass("secondary")}>
            <Icon name="printer" className="h-4 w-4" />
            {c.status === "SIGNED" || c.status === "CANCELLED" ? "In / Lưu PDF" : "Xem bản in"}
          </Link>
        )}
      </div>
    </header>
  );
}
