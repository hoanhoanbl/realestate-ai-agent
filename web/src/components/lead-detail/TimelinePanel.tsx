"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { LeadNoteForm } from "@/components/LeadAssignmentPanel";
import ChatList from "@/components/LeadChatHistory";
import LeadStatusBadge from "@/components/LeadStatusBadge";
import ViewingHistory from "@/components/ViewingHistory";
import { Icon, TableTabs } from "@/components/ui";
import { formatDateTime, getLeadChatLogs, type LeadChatLog, type LeadDetail, type LeadEvent } from "@/lib/api";
import { toTimeline, type TimelineGroup, type TimelineTone } from "@/lib/leadTimeline";
import { formatShort } from "@/lib/time";

type Tab = "TIMELINE" | "CHAT" | "VIEWINGS" | "OTHERS";
type Filter = "ALL" | TimelineGroup;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "ALL", label: "Tất cả" },
  { value: "CUSTOMER", label: "Khách" },
  { value: "STAFF", label: "Nhân viên" },
  { value: "AUTO", label: "Tự động" },
];

const TONES: Record<TimelineTone, string> = {
  blue: "bg-blue-100 text-blue-700",
  green: "bg-emerald-100 text-emerald-700",
  amber: "bg-amber-100 text-amber-800",
  violet: "bg-violet-100 text-violet-700",
  rose: "bg-rose-100 text-rose-700",
  slate: "bg-slate-100 text-slate-600",
};

export default function TimelinePanel({ lead, events, onChanged }: { lead: LeadDetail; events: LeadEvent[]; onChanged: () => void }) {
  const [tab, setTab] = useState<Tab>("TIMELINE");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [logs, setLogs] = useState<LeadChatLog[]>([]);

  // Lịch sử chat Telegram (FE-36): lỗi tải thì ẩn tab, không làm hỏng trang
  useEffect(() => {
    let cancelled = false;
    getLeadChatLogs(lead.id)
      .then((data) => { if (!cancelled) setLogs(data); })
      .catch(() => { if (!cancelled) setLogs([]); });
    return () => { cancelled = true; };
  }, [lead.id]);

  const items = useMemo(() => toTimeline(events), [events]);
  const shown = filter === "ALL" ? items : items.filter((i) => i.group === filter);
  const viewings = lead.viewings ?? [];
  const others = lead.otherBookings ?? [];

  const tabs = [
    { value: "TIMELINE" as Tab, label: "Dòng thời gian" },
    ...(logs.length > 0 ? [{ value: "CHAT" as Tab, label: "Chat Telegram", count: logs.length }] : []),
    ...(viewings.length > 1 ? [{ value: "VIEWINGS" as Tab, label: "Buổi xem", count: viewings.length }] : []),
    ...(others.length > 0 ? [{ value: "OTHERS" as Tab, label: "Đặt lần khác", count: others.length }] : []),
  ];
  const current = tabs.some((t) => t.value === tab) ? tab : "TIMELINE";

  return (
    <section aria-label="Lịch sử của khách" className="adm-panel ld-side-in">
      <TableTabs label="Chọn loại lịch sử" tabs={tabs} value={current} onChange={setTab} />

      {current === "TIMELINE" && (
        <div role="group" aria-label="Lọc theo người làm" className="flex flex-wrap gap-1.5 border-b border-slate-200 px-3 py-2.5">
          {FILTERS.map((f) => {
            const on = filter === f.value;
            const count = f.value === "ALL" ? items.length : items.filter((i) => i.group === f.value).length;
            return (
              <button
                key={f.value}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(f.value)}
                className={`min-h-11 rounded-lg px-2.5 text-[13px] font-semibold transition sm:min-h-8 ${on ? "bg-brand-600 text-white" : "bg-slate-50 text-slate-600 hover:bg-slate-100"}`}
              >
                {f.label} <span className={on ? "text-blue-100" : "text-slate-500"}>{count}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
        {current === "TIMELINE" &&
          (shown.length === 0 ? (
            <p className="text-sm text-slate-500">Chưa có sự kiện nào.</p>
          ) : (
            <ol key={filter} className="ld-timeline">
              {shown.map((item) => (
                <li key={item.id}>
                  <i className={TONES[item.tone]}>
                    <Icon name={item.icon} className="h-[17px] w-[17px]" />
                  </i>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold text-slate-900">{item.title}</p>
                    {item.detail && <p className="mt-0.5 text-[12.5px] text-slate-600 [overflow-wrap:anywhere]">{item.detail}</p>}
                  </div>
                  <time dateTime={item.at} title={formatDateTime(item.at)} className="shrink-0 pt-0.5 text-xs text-slate-500">
                    {formatShort(item.at)}
                  </time>
                </li>
              ))}
            </ol>
          ))}
        {current === "CHAT" && <ChatList logs={logs} />}
        {current === "VIEWINGS" && <ViewingHistory viewings={viewings} />}
        {current === "OTHERS" && (
          <ul className="space-y-2 text-sm">
            {others.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/admin/leads/${b.id}`} className="font-semibold text-brand-700 hover:underline">
                  #{b.id} {b.propertyName ?? "Chưa có căn"}
                </Link>
                <LeadStatusBadge status={b.status} short />
                <span className="text-xs text-slate-500">{b.viewingTime ? `hẹn ${formatShort(b.viewingTime)}` : `đặt ${formatShort(b.createdAt)}`}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <LeadNoteForm lead={lead} onChanged={onChanged} />
    </section>
  );
}
