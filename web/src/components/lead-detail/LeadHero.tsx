import LeadStatusBadge from "@/components/LeadStatusBadge";
import LevelBadge from "@/components/LevelBadge";
import { Avatar, Icon, type IconName } from "@/components/ui";
import { LOST_REASON_LABELS, type LeadDetail, type LeadEvent, type LeadStatus } from "@/lib/api";
import { stepTimes } from "@/lib/leadTimeline";
import { formatShort } from "@/lib/time";

const STEPS: { label: string; icon: IconName }[] = [
  { label: "Đặt lịch", icon: "calendar" },
  { label: "Chốt lịch", icon: "check" },
  { label: "Xem nhà", icon: "home" },
  { label: "Hợp đồng", icon: "contract" },
  { label: "Ký cọc", icon: "sign" },
];

// Số nấc đã qua theo trạng thái; LOST tính theo những mốc đã ghi được
const DONE: Record<Exclude<LeadStatus, "LOST">, number> = { CONSULTING: 1, NEW: 1, CONFIRMED: 2, VIEWED: 3, DEPOSIT: 4, SIGNED: 5 };

function Stepper({ lead, events }: { lead: LeadDetail; events: LeadEvent[] }) {
  const times = stepTimes(events, lead.createdAt);
  const lost = lead.status === "LOST";
  const reached = times.reduce((n, t, i) => (t ? i + 1 : n), 1);
  const done = lead.status === "LOST" ? reached : DONE[lead.status];
  const share = Math.min(1, Math.max(0, done - 1) / (STEPS.length - 1));

  return (
    <ol className="ld-steps" aria-label="Tiến độ của khách">
      <li aria-hidden className="ld-rail">
        <span style={{ transform: `scaleX(${share})` }} />
      </li>
      {STEPS.map((step, i) => {
        const passed = i < done;
        const current = i === done;
        const signed = lead.status === "SIGNED" && i === STEPS.length - 1;
        const state = signed ? "end" : passed ? "done" : current ? (lost ? "lost" : "now") : "todo";
        const note = passed
          ? times[i]
            ? formatShort(times[i] as string)
            : "Đã qua"
          : current
            ? lost
              ? "Đã đóng"
              : lead.status === "CONSULTING"
                ? "Đang tư vấn"
                : "Đang chờ"
            : "–";
        return (
          <li key={step.label} data-state={state} aria-current={current ? "step" : undefined}>
            <i>
              <Icon name={state === "done" ? "check" : state === "lost" ? "close" : step.icon} className="h-[18px] w-[18px]" />
            </i>
            <b>{step.label}</b>
            <small>{note}</small>
          </li>
        );
      })}
    </ol>
  );
}

export default function LeadHero({ lead, events }: { lead: LeadDetail; events: LeadEvent[] }) {
  const tel = lead.phone.replace(/[^\d+]/g, "");
  return (
    <header className="adm-panel ld-hero">
      <div className="flex min-w-0 items-center gap-4">
        <Avatar name={lead.name} />
        <div className="min-w-0">
          <h1 className="text-[22px] font-bold leading-tight tracking-tight text-slate-900 [overflow-wrap:anywhere]">{lead.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <LeadStatusBadge status={lead.status} short />
            <span className="inline-flex items-center gap-1">
              <LevelBadge level={lead.level} />
              {lead.score !== null && <span className="text-xs font-bold text-slate-700">{lead.score}</span>}
            </span>
            {lead.status === "LOST" && lead.lostReason && (
              <span className="text-xs text-rose-700">Lý do: {LOST_REASON_LABELS[lead.lostReason] ?? lead.lostReason}</span>
            )}
            {lead.automationStatus === "FAILED" && (
              <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-700">Tự động bị lỗi</span>
            )}
          </div>
        </div>
      </div>
      <Stepper lead={lead} events={events} />
      <div className="ld-cta">
        {tel && (
          <a href={`tel:${tel}`} className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white transition hover:bg-[#065f46]">
            <Icon name="phone" className="h-4 w-4" />
            Gọi {lead.phone}
          </a>
        )}
        {lead.email && (
          <a href={`mailto:${lead.email}`} aria-label="Gửi email cho khách" title="Gửi email" className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100 text-slate-700 transition hover:bg-slate-200">
            <Icon name="mail" />
          </a>
        )}
      </div>
    </header>
  );
}
