"use client";

import { useState } from "react";
import { Icon, Modal } from "@/components/ui";
import { formatDateTime, type ReportDetail, type ReportRow } from "@/lib/api";
import { analysisOf, periodLabel } from "@/lib/report";

export type ReportTab = "OVERVIEW" | "SALES" | "PROPERTIES";
const TABS: { value: ReportTab; label: string }[] = [
  { value: "OVERVIEW", label: "Tổng quan" },
  { value: "SALES", label: "Đội sale" },
  { value: "PROPERTIES", label: "Căn nhà" },
];

interface Props {
  list: ReportRow[];
  selectedId: number;
  detail: ReportDetail | null;
  tab: ReportTab;
  running: boolean;
  onSelect: (id: number) => void;
  onTab: (tab: ReportTab) => void;
  onRun: () => void;
}

// Đầu trang báo cáo: chọn tuần, câu kết luận của AI, điểm bất thường, tạo báo cáo và ba tab
export default function ReportHero({ list, selectedId, detail, tab, running, onSelect, onTab, onRun }: Props) {
  const [alerts, setAlerts] = useState(false);
  // Danh sách mới nhất trước: "tuần sau" là phần tử đứng trước
  const index = list.findIndex((r) => r.id === selectedId);
  const newer = index > 0 ? list[index - 1] : null;
  const older = index >= 0 ? (list[index + 1] ?? null) : null;
  const ai = detail ? analysisOf(detail).aiUsed : false;
  return (
    <header className="rp-hero">
      {/* eslint-disable-next-line @next/next/no-img-element -- ảnh nền trang trí, lưu sẵn trong public */}
      <img src="/admin-hero.webp" alt="" className="absolute inset-0 -z-20 h-full w-full object-cover" />
      <div aria-hidden className="rp-hero-shade" />
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="rp-week">
          <button type="button" aria-label="Báo cáo cũ hơn" disabled={!older} onClick={() => older && onSelect(older.id)}>
            <Icon name="chevronLeft" className="h-[18px] w-[18px]" />
          </button>
          <label className="relative flex min-w-0 items-center">
            <Icon name="calendar" className="pointer-events-none absolute left-1 h-[18px] w-[18px]" />
            <span className="sr-only">Chọn báo cáo</span>
            <select className="rp-pick" value={selectedId} onChange={(e) => onSelect(Number(e.target.value))}>
              {!list.some((r) => r.id === selectedId) && detail && <option value={selectedId}>{periodLabel(detail)}</option>}
              {list.map((r) => (
                <option key={r.id} value={r.id}>
                  {periodLabel(r)}
                </option>
              ))}
            </select>
          </label>
          <button type="button" aria-label="Báo cáo mới hơn" disabled={!newer} onClick={() => newer && onSelect(newer.id)}>
            <Icon name="chevronRight" className="h-[18px] w-[18px]" />
          </button>
        </div>
        {detail && (
          <span className="rp-chip" title={`Tạo lúc ${formatDateTime(detail.createdAt)}`}>
            <Icon name="sparkles" className="h-4 w-4" />
            {ai ? "AI tóm tắt" : "Tóm tắt từ số liệu, AI không khả dụng"}
          </span>
        )}
        {detail && detail.alerts.length > 0 && (
          <button type="button" className="rp-chip rp-chip-alert" onClick={() => setAlerts(true)}>
            <Icon name="alert" className="h-4 w-4" />
            {detail.alerts.length} điểm bất thường
          </button>
        )}
        <button type="button" className="rp-run" disabled={running} onClick={onRun}>
          <Icon name="sparkles" className="h-[18px] w-[18px]" />
          {running ? "Đang tạo…" : "Tạo báo cáo ngay"}
        </button>
      </div>
      <h1>{detail ? analysisOf(detail).headline : "Đang tải báo cáo…"}</h1>
      <div role="group" aria-label="Phần của báo cáo" className="rp-tabs">
        {TABS.map((t) => (
          <button key={t.value} type="button" aria-pressed={tab === t.value} onClick={() => onTab(t.value)}>
            {t.label}
          </button>
        ))}
      </div>
      {detail && (
        <Modal open={alerts} onClose={() => setAlerts(false)} width={520} tone="red" icon="alert" title="Điểm bất thường trong tuần" description={periodLabel(detail)}>
          <ul className="adm-modal-body space-y-3 p-4 sm:p-5">
            {detail.alerts.map((a, i) => (
              <li key={i} className="flex gap-3 text-sm text-slate-800">
                <Icon name="alert" className="h-5 w-5 shrink-0 text-rose-600" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{a}</span>
              </li>
            ))}
          </ul>
          <footer className="adm-modal-foot">
            <button type="button" className="adm-modal-btn" data-tone="blue" onClick={() => setAlerts(false)}>
              Đã hiểu
            </button>
          </footer>
        </Modal>
      )}
    </header>
  );
}
