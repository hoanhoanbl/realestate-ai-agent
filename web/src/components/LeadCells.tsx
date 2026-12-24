import LeadStatusBadge from "@/components/LeadStatusBadge";
import LevelBadge from "@/components/LevelBadge";
import { Icon, type IconName } from "@/components/ui";
import type { Lead, LeadStatus, Level } from "@/lib/api";

// Các ô riêng của danh sách khách: điểm AI, tiến độ, ba bước tự động

const LEVEL_RING: Record<Level, string> = { HOT: "text-red-500", WARM: "text-amber-500", COLD: "text-sky-500" };

export function ScoreRing({ score, level, size = "md" }: { score: number | null; level: Level | null; size?: "md" | "lg" }) {
  const share = Math.max(0, Math.min(100, score ?? 0));
  return (
    <span className={`relative grid shrink-0 place-items-center ${size === "lg" ? "h-[72px] w-[72px]" : "h-11 w-11"}`}>
      <svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90" fill="none" strokeWidth={4.5} aria-hidden>
        <circle cx="22" cy="22" r="18" className="text-slate-200" stroke="currentColor" />
        {share > 0 && (
          <circle cx="22" cy="22" r="18" pathLength={100} stroke="currentColor" strokeLinecap="round" strokeDasharray={`${share} 100`} className={level ? LEVEL_RING[level] : "text-slate-400"} />
        )}
      </svg>
      <span className={`relative font-bold text-slate-900 ${size === "lg" ? "text-[22px]" : "text-[13px]"}`}>{score ?? "–"}</span>
    </span>
  );
}

export function AiScore({ lead }: { lead: Lead }) {
  return (
    <div className="flex items-center gap-3">
      <ScoreRing score={lead.score} level={lead.level} />
      <div className="min-w-0">
        <LevelBadge level={lead.level} />
        {lead.reason && (
          <p className="mt-1 line-clamp-2 max-w-[340px] text-[12.5px] leading-snug text-slate-600" title={lead.reason}>
            {lead.reason}
          </p>
        )}
      </div>
    </div>
  );
}

const STEPS: Record<LeadStatus, { at: number; tone: string }> = {
  CONSULTING: { at: 0, tone: "" },
  NEW: { at: 1, tone: "bg-slate-500" },
  CONFIRMED: { at: 2, tone: "bg-blue-500" },
  VIEWED: { at: 3, tone: "bg-violet-500" },
  DEPOSIT: { at: 4, tone: "bg-amber-500" },
  SIGNED: { at: 5, tone: "bg-emerald-500" },
  LOST: { at: 0, tone: "" },
};

// Nhãn trạng thái và 5 nấc: mới, chốt lịch, xem nhà, làm hợp đồng, đã ký
export function LeadProgress({ status }: { status: LeadStatus }) {
  const { at, tone } = STEPS[status] ?? STEPS.NEW;
  return (
    <div>
      <LeadStatusBadge status={status} short />
      <div aria-hidden className="mt-2 flex w-32 gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className={`h-[5px] flex-1 rounded-full ${n <= at ? tone : "bg-slate-200"}`} />
        ))}
      </div>
    </div>
  );
}

function AutoIcon({ icon, label, tone }: { icon: IconName; label: string; tone: "on" | "off" | "bad" }) {
  const color = tone === "on" ? "bg-emerald-100 text-emerald-700" : tone === "bad" ? "bg-rose-100 text-rose-700" : "bg-slate-100 text-slate-500";
  return (
    <span role="img" aria-label={label} title={label} className={`grid h-8 w-8 place-items-center rounded-[10px] ${color}`}>
      <Icon name={icon} className="h-[17px] w-[17px]" />
    </span>
  );
}

// Email cho khách, báo nhân viên, và kết quả chung của luồng tự động. Lỗi nằm trong chú thích khi rê chuột
export function AutomationIcons({ lead }: { lead: Lead }) {
  const sent = (v: boolean | null) => (v === null ? "chưa rõ" : v ? "đã gửi" : "chưa gửi");
  const result =
    lead.automationStatus === "FAILED"
      ? { icon: "alert" as const, tone: "bad" as const, label: `Tự động bị lỗi${lead.automationError ? `: ${lead.automationError}` : ""}` }
      : lead.automationStatus === "COMPLETED"
        ? { icon: "check" as const, tone: "on" as const, label: "Tự động đã chạy xong" }
        : { icon: "clock" as const, tone: "off" as const, label: "Tự động đang xử lý" };
  return (
    <div className="flex gap-1.5">
      <AutoIcon icon="mail" tone={lead.emailSent ? "on" : "off"} label={`Email cho khách: ${sent(lead.emailSent)}`} />
      <AutoIcon icon="bell" tone={lead.staffNotified ? "on" : "off"} label={`Báo nhân viên: ${sent(lead.staffNotified)}`} />
      <AutoIcon {...result} />
    </div>
  );
}
