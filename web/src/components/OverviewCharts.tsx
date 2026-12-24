"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Overview } from "@/lib/overview";

const order = (i: number) => ({ "--i": i }) as CSSProperties;

// Số đếm lên khi mới mở trang, và chạy tiếp từ số cũ khi dữ liệu đổi (trang tự tải lại mỗi 15 giây)
export function CountUp({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const [shown, setShown] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    const from = last.current;
    if (from === value) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let start = 0;
    let frame = 0;
    const tick = (now: number) => {
      start ||= now;
      const p = reduced ? 1 : Math.min(1, (now - start) / 900);
      last.current = p === 1 ? value : from + (value - from) * (1 - (1 - p) ** 3);
      setShown(last.current);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown.toLocaleString("vi-VN", { maximumFractionDigits: decimals })}</>;
}

type Point = [number, number];

// Đường cong mềm qua các điểm, tiếp tuyến ngang nên không vọt quá giá trị thật
function curve(points: Point[]): string {
  return points
    .map((p, i) => {
      if (i === 0) return `M${p[0]},${p[1]}`;
      const q = points[i - 1];
      const mid = (q[0] + p[0]) / 2;
      return `C${mid},${q[1]} ${mid},${p[1]} ${p[0]},${p[1]}`;
    })
    .join("");
}

function toPoints(values: number[], width: number, height: number, max: number, pad: number): Point[] {
  return values.map((v, i) => [(i * width) / Math.max(1, values.length - 1), height - pad - (v / max) * (height - pad * 2)]);
}

// Đường tiền cọc cộng dồn ở đáy ô xanh
export function Sparkline({ values }: { values: number[] }) {
  const line = curve(toPoints(values, 300, 92, Math.max(1, ...values), 8));
  return (
    <svg viewBox="0 0 300 92" preserveAspectRatio="none" aria-hidden className="absolute inset-x-0 bottom-0 h-24 w-full">
      <g className="adm-reveal">
        <path d={`${line}L300,92L0,92Z`} fill="#ffffff" fillOpacity={0.16} />
        <path d={line} fill="none" stroke="#fbbf24" strokeWidth={3} vectorEffect="non-scaling-stroke" />
      </g>
    </svg>
  );
}

export function Gauge({ percent }: { percent: number }) {
  const value = Math.min(100, Math.max(0, percent));
  const arc = "M20,104A80,80 0 0 1 180,104";
  return (
    <svg viewBox="0 0 200 116" role="img" aria-label={`Tỉ lệ chốt ${percent}%`} className="mx-auto mt-1 h-[128px] w-full">
      <path d={arc} fill="none" stroke="var(--color-slate-100)" strokeWidth={18} strokeLinecap="round" />
      {value > 0 && (
        <path
          d={arc}
          pathLength={100}
          fill="none"
          stroke="#10b981"
          strokeWidth={18}
          strokeLinecap="round"
          className="adm-arc"
          style={{ strokeDasharray: `${value} 100` }}
        />
      )}
      <text x="100" y="98" textAnchor="middle" fontSize="36" fontWeight="700" fill="var(--color-slate-900)">
        <CountUp value={percent} decimals={1} />%
      </text>
    </svg>
  );
}

const W = 640;
const H = 200;
const PAD = 12;

export function TrendChart({ data }: { data: Overview["trend"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(4, ...data.map((d) => Math.max(d.leads, d.viewings)));
  const leads = toPoints(data.map((d) => d.leads), W, H, max, PAD);
  const viewings = toPoints(data.map((d) => d.viewings), W, H, max, PAD);
  const leadLine = curve(leads);
  const active = hover === null ? null : data[hover];
  const left = hover === null ? 0 : (hover / (data.length - 1)) * 100;
  const dot = (y: number, color: string) => (
    <span
      className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white transition-[left,top] duration-200 ease-out"
      style={{ left: `${left}%`, top: `${(y / H) * 100}%`, backgroundColor: color }}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mt-1 flex gap-4 text-xs text-slate-600">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-brand-500" />Khách mới</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />Buổi xem nhà</span>
        <span className="ml-auto text-slate-500">Cao nhất {max}/ngày</span>
      </div>
      <div
        aria-hidden
        className="relative mt-2 min-h-[168px] flex-1 touch-pan-y"
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(data.length - 1, Math.round(((e.clientX - box.left) / box.width) * (data.length - 1)))));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
          <defs>
            <linearGradient id="trend-fill" x2="0" y2="1">
              <stop stopColor="#3b82f6" stopOpacity={0.36} />
              <stop offset="1" stopColor="#3b82f6" stopOpacity={0} />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((k) => (
            <line key={k} x1="0" x2={W} y1={PAD + k * (H - PAD * 2)} y2={PAD + k * (H - PAD * 2)} stroke="var(--color-slate-200)" vectorEffect="non-scaling-stroke" />
          ))}
          <g className="adm-reveal">
            <path d={`${leadLine}L${W},${H - PAD}L0,${H - PAD}Z`} fill="url(#trend-fill)" />
            <path d={curve(viewings)} fill="none" stroke="#f59e0b" strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            <path d={leadLine} fill="none" stroke="#3b82f6" strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </g>
        </svg>
        {active && hover !== null && (
          <>
            <span className="absolute inset-y-0 w-px bg-slate-300 transition-[left] duration-200 ease-out" style={{ left: `${left}%` }} />
            {dot(viewings[hover][1], "#f59e0b")}
            {dot(leads[hover][1], "#3b82f6")}
            <span
              className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-lg bg-[#0a1324] px-3 py-2 text-xs text-white shadow-lg transition-[left,transform] duration-200 ease-out"
              style={{ left: `${left}%`, transform: `translateX(${left > 50 ? "calc(-100% - 12px)" : "12px"})` }}
            >
              <b>{active.label}</b>: {active.leads} khách mới, {active.viewings} buổi xem
            </span>
          </>
        )}
      </div>
      <div aria-hidden className="mt-1.5 flex justify-between text-xs text-slate-500">
        {[0, 3, 6, 10].map((i) => <span key={i}>{data[i]?.label}</span>)}
        <span>Hôm nay</span>
      </div>
      {/* Bản chữ cho trình đọc màn hình. Bọc trong div vì sr-only đặt thẳng lên bảng vẫn làm tràn ngang trang */}
      <div className="sr-only">
        <table>
        <caption>Khách mới và buổi xem nhà trong 14 ngày qua</caption>
        <thead><tr><th>Ngày</th><th>Khách mới</th><th>Buổi xem</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.label}><td>{d.label}</td><td>{d.leads}</td><td>{d.viewings}</td></tr>)}</tbody>
      </table>
      </div>
    </div>
  );
}

const STEP_COLORS = ["#1e3a8a", "#1d4ed8", "#2563eb", "#0e7490", "#047857"];

export function FunnelChart({ steps }: { steps: Overview["steps"] }) {
  const first = Math.max(1, steps[0]?.value ?? 0);
  return (
    <ul className="mt-3 flex flex-1 flex-col justify-between gap-1">
      {steps.map((s, i) => {
        const before = i > 0 ? steps[i - 1].value : 0;
        return (
          <li key={s.label} className="grid flex-1 grid-cols-[6.25rem_1fr_3rem] items-center gap-2 text-sm">
            <span className="text-slate-600">{s.label}</span>
            <span className="flex h-full min-h-9 justify-center">
              <span
                className="adm-grow flex items-center justify-center rounded-lg font-bold text-white"
                style={{ width: `${Math.max(13, (s.value / first) * 100)}%`, backgroundColor: STEP_COLORS[i], ...order(i) }}
              >
                {s.value}
              </span>
            </span>
            <span className="text-right text-xs text-slate-500">
              {i > 0 && before > 0 ? `${Math.round((s.value / before) * 100)}%` : ""}
              {i > 0 && before > 0 && <span className="sr-only"> so với bước trước</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function LevelDonut({ levels }: { levels: Overview["levels"] }) {
  const total = levels.reduce((s, l) => s + l.value, 0);
  const parts = levels.filter((l) => l.value > 0);
  const gap = parts.length > 1 ? 1 : 0;
  const slices = parts.map((l, i) => ({
    ...l,
    size: (l.value / total) * 100,
    offset: (parts.slice(0, i).reduce((s, p) => s + p.value, 0) / total) * 100,
  }));
  return (
    <div className="mt-2 flex flex-1 flex-col items-center justify-between gap-3">
      <svg viewBox="0 0 150 150" className="h-[142px] w-[142px]" role="img" aria-label={levels.map((l) => `${l.label}: ${l.value}`).join(", ")}>
        <circle cx="75" cy="75" r="54" fill="none" stroke="var(--color-slate-100)" strokeWidth="20" />
        {slices.map((s) => (
          <circle
            key={s.label}
            cx="75"
            cy="75"
            r="54"
            pathLength={100}
            fill="none"
            stroke={s.color}
            strokeWidth="20"
            className="adm-arc"
            style={{ strokeDasharray: `${Math.max(0.5, s.size - gap)} 100`, strokeDashoffset: -s.offset }}
            transform="rotate(-90 75 75)"
          />
        ))}
        <text x="75" y="78" textAnchor="middle" fontSize="30" fontWeight="700" fill="var(--color-slate-900)">
          <CountUp value={levels[0].value} />
        </text>
        <text x="75" y="95" textAnchor="middle" fontSize="12" fill="var(--color-slate-500)">khách HOT</text>
      </svg>
      <ul className="grid w-full grid-cols-2 gap-x-5 gap-y-1.5 text-sm">
        {levels.map((l) => (
          <li key={l.label} className="flex items-center gap-2 text-slate-600">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: l.color }} />
            {l.label}
            <b className="ml-auto text-slate-900">{l.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
