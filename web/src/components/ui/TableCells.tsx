import type { ReactNode } from "react";
import { formatVnd } from "@/lib/api";
import { splitMoney } from "@/lib/overview";

// Các mảnh nhỏ dùng trong ô của DataTable

const AVATAR_TONES = [
  "bg-blue-100 text-blue-800",
  "bg-emerald-100 text-emerald-800",
  "bg-amber-100 text-amber-800",
  "bg-violet-100 text-violet-800",
  "bg-rose-100 text-rose-800",
  "bg-sky-100 text-sky-800",
];

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (words[0][0] + last).toUpperCase();
}

// Ô chữ cái đầu của tên; cùng một tên luôn cùng một màu ở mọi trang
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  let sum = 0;
  for (const ch of name) sum += ch.codePointAt(0) ?? 0;
  const box = size === "sm" ? "h-[30px] w-[30px] rounded-[10px] text-[11px]" : "h-[42px] w-[42px] rounded-[13px] text-sm";
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center font-bold ${box} ${AVATAR_TONES[sum % AVATAR_TONES.length]}`}>
      {initials(name)}
    </span>
  );
}

// Ảnh chữ cái + tên + dòng phụ
export function PersonCell({ name, children, sub, size }: { name: string; children?: ReactNode; sub?: ReactNode; size?: "sm" | "md" }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar name={name} size={size} />
      <div className="min-w-0">
        {children ?? <span className="font-medium text-slate-800">{name}</span>}
        {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
      </div>
    </div>
  );
}

// "15 tỷ" cho dễ đọc lướt, rê chuột thấy số đầy đủ
export function Money({ value }: { value: string | number | null }) {
  if (value === null || Number.isNaN(Number(value))) return <span className="text-slate-500">{formatVnd(value)}</span>;
  const m = splitMoney(Number(value));
  return (
    <span title={formatVnd(value)} className="whitespace-nowrap text-[15px] font-bold text-slate-900">
      {m.value.toLocaleString("vi-VN", { maximumFractionDigits: m.decimals })} {m.unit}
    </span>
  );
}
