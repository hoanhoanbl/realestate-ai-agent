import type { ReactNode } from "react";
import Icon, { type IconName } from "./Icon";

export type StatTone = "blue" | "green" | "amber" | "violet" | "rose";

const TONES: Record<StatTone, string> = {
  blue: "bg-blue-100 text-blue-700",
  green: "bg-emerald-100 text-emerald-700",
  amber: "bg-amber-100 text-amber-800",
  violet: "bg-violet-100 text-violet-700",
  rose: "bg-rose-100 text-rose-700",
};

// Ô số ở đầu trang. Có onClick thì là nút lọc: bấm để chỉ xem nhóm đó, bấm lại để bỏ
export default function StatTile({ icon, tone, value, label, extra, title, pressed, onClick }: { icon: IconName; tone: StatTone; value: ReactNode; label: string; extra?: ReactNode; title?: string; pressed?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span className={`pg-tile-icon ${TONES[tone]}`}>
        <Icon name={icon} className="h-[22px] w-[22px]" />
      </span>
      <span className="min-w-0">
        <b className="block whitespace-nowrap text-[23px] font-bold leading-tight tracking-tight text-slate-900">{value}</b>
        <span className="block text-[13px] leading-snug text-slate-600">{label}</span>
      </span>
      {extra && <span className="ml-auto self-start">{extra}</span>}
    </>
  );
  if (!onClick) return <div className="adm-panel pg-tile" title={title}>{body}</div>;
  return (
    <button type="button" className="adm-panel pg-tile" aria-pressed={pressed} onClick={onClick}>
      {body}
    </button>
  );
}
