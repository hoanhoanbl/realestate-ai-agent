import { Icon } from "@/components/ui";

// Biểu đồ thanh ngang so sánh hai kỳ (tuần này / tuần trước), vẽ bằng CSS, không cần thư viện
export interface CompareRow {
  label: string;
  current: number;
  previous: number;
  // Tăng là xấu (khách không đến, không mua...)
  bad?: boolean;
}

// Chênh lệch có mũi tên và dấu, không chỉ dựa vào màu
export function Delta({ value, bad = false }: { value: number; bad?: boolean }) {
  const tone = value === 0 ? "bg-slate-100 text-slate-600" : value > 0 !== bad ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700";
  return (
    <span className={`inline-flex items-center gap-0.5 whitespace-nowrap rounded-lg px-1.5 py-0.5 text-xs font-bold ${tone}`} title="So với tuần trước">
      {value !== 0 && <Icon name="arrowUp" className={`h-3 w-3 ${value < 0 ? "rotate-180" : ""}`} />}
      {value > 0 ? `+${value}` : value}
      <span className="sr-only"> so với tuần trước</span>
    </span>
  );
}

export function CompareLegend() {
  return (
    <span className="flex flex-wrap justify-end gap-x-3 text-xs text-slate-600">
      <span className="inline-flex items-center gap-1.5">
        <i aria-hidden className="h-2.5 w-2.5 rounded-[3px] bg-[#2563eb]" /> Tuần này
      </span>
      <span className="inline-flex items-center gap-1.5">
        <i aria-hidden className="h-2.5 w-2.5 rounded-[3px] bg-slate-300" /> Tuần trước
      </span>
    </span>
  );
}

export default function CompareBars({ rows }: { rows: CompareRow[] }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.current, r.previous]));
  const bar = (value: number, tone: string) => <i aria-hidden className={`ld-bar block h-[11px] rounded-r-md ${tone}`} style={{ width: `${(value / max) * 82}%`, minWidth: value > 0 ? 4 : 0 }} />;
  return (
    <ul className="rp-compare">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="text-slate-700">{r.label}</span>
          <span className="grid gap-[3px] text-xs">
            <span className="flex items-center gap-2 font-bold text-slate-900">
              {bar(r.current, "bg-[#2563eb]")}
              <span className="sr-only">Tuần này </span>
              {r.current}
            </span>
            <span className="flex items-center gap-2 text-slate-600">
              {bar(r.previous, "bg-slate-300")}
              <span className="sr-only">Tuần trước </span>
              {r.previous}
            </span>
          </span>
          <Delta value={r.current - r.previous} bad={r.bad} />
        </li>
      ))}
    </ul>
  );
}
