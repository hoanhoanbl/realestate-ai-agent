import type { CSSProperties, ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui";

// Thẻ màu "việc cần làm" ở trang chi tiết khách và chi tiết hợp đồng. Nền màu cố định ở cả hai chế độ sáng, tối
export type ActionTone = "todo" | "done" | "off";

const TONE: Record<ActionTone, string> = { todo: "", done: "ld-do-done", off: "ld-do-off" };

const BASE = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60";
// Mã màu cố định để nền tối không đổi theo
export const ACTION_MAIN = `${BASE} bg-[#ffffff] text-[#12256b] hover:bg-[#dbeafe]`;
export const ACTION_SIDE = `${BASE} bg-white/15 text-white hover:bg-white/25`;

export default function ActionCard({ id, tone = "todo", kicker, icon, title, hint, children }: { id?: string; tone?: ActionTone; kicker: string; icon: IconName; title: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <section id={id} className={`ld-do adm-enter scroll-mt-20 ${TONE[tone]}`} style={{ "--i": 1 } as CSSProperties}>
      <p className="flex items-center gap-1.5 text-xs font-semibold text-white/90">
        <Icon name={icon} className="h-4 w-4" />
        {kicker}
      </p>
      <h2 className="mt-1.5 text-lg font-bold leading-snug text-white">{title}</h2>
      {hint && <p className="mt-1 text-[13px] text-white/90">{hint}</p>}
      {children}
    </section>
  );
}
