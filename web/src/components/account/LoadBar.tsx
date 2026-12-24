import type { TeamOpenStatus, TeamOwner } from "@/lib/api";

const PARTS: { key: TeamOpenStatus; label: string; color: string }[] = [
  { key: "CONSULTING", label: "đang tư vấn", color: "#06b6d4" },
  { key: "NEW", label: "chờ duyệt", color: "#f59e0b" },
  { key: "CONFIRMED", label: "đã chốt lịch", color: "#3b82f6" },
  { key: "VIEWED", label: "đã xem nhà", color: "#8b5cf6" },
  { key: "DEPOSIT", label: "làm hợp đồng", color: "#10b981" },
];

// Số khách đang giữ và thanh màu chia theo chặng. max: người giữ nhiều nhất, để các dòng so được với nhau
export default function LoadBar({ open, max }: { open: TeamOwner["open"] | null; max: number }) {
  if (!open) return <span className="text-slate-500">–</span>;
  const parts = PARTS.filter((p) => open[p.key] > 0);
  const text = parts.map((p) => `${open[p.key]} ${p.label}`).join(", ");
  return (
    <span className="flex items-center gap-2.5" title={text || "Không giữ khách nào"}>
      <b className="w-6 text-right text-[15px] text-slate-900">{open.total}</b>
      <span aria-hidden className="pg-track ac-load">
        {parts.map((p) => (
          <span key={p.key} style={{ width: `${(open[p.key] / Math.max(1, max)) * 100}%`, background: p.color }} />
        ))}
      </span>
      {text && <span className="sr-only">: {text}</span>}
    </span>
  );
}
