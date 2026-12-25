"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import LeadStatusBadge from "@/components/LeadStatusBadge";
import LevelBadge from "@/components/LevelBadge";
import { DataTable, PersonCell, rowActionClass, TableTabs, type Column, type RowGroup } from "@/components/ui";
import { VIEWING_STATUS_LABELS, type OwnScheduleRow, type ScheduleRow } from "@/lib/api";
import { canReschedule, SLOT_LABEL, slotState, slotTitle } from "@/lib/calendar";
import { dayLabel, formatDate, formatTime, vnDayKey } from "@/lib/time";

type Tab = "UPCOMING" | "PAST";

// Kiểu xem danh sách của trang Lịch xem
export default function ScheduleTable({ rows, now, failed, onReschedule }: { rows: ScheduleRow[] | null; now: number; failed: boolean; onReschedule: (row: OwnScheduleRow) => void }) {
  const [tab, setTab] = useState<Tab>("UPCOMING");

  const { upcoming, past } = useMemo(() => {
    const all = rows ?? [];
    return {
      upcoming: all.filter((r) => new Date(r.viewingTime).getTime() >= now),
      past: all.filter((r) => new Date(r.viewingTime).getTime() < now).reverse(),
    };
  }, [rows, now]);

  const visible = tab === "UPCOMING" ? upcoming : past;

  // Nhóm theo ngày (giờ Việt Nam), giữ thứ tự đã sắp
  const groups = useMemo<RowGroup<ScheduleRow>[]>(() => {
    const map = new Map<string, ScheduleRow[]>();
    for (const r of visible) {
      const key = vnDayKey(r.viewingTime);
      map.set(key, [...(map.get(key) ?? []), r]);
    }
    return [...map.entries()].map(([key, items]) => ({
      key,
      rows: items,
      title: (
        <>
          {dayLabel(items[0].viewingTime)}
          <span className="ml-2 font-normal text-slate-500">
            {formatDate(items[0].viewingTime)} · {items.length} lịch
          </span>
        </>
      ),
    }));
  }, [visible]);

  const reschedule = (r: ScheduleRow) =>
    canReschedule(r, now) ? (
      <div data-no-row-click className="inline-block text-left">
        <button type="button" onClick={() => onReschedule(r)} className={rowActionClass()}>
          Đổi giờ
        </button>
      </div>
    ) : null;

  const columns: Column<ScheduleRow>[] = [
    { key: "time", header: "Giờ xem", cell: (r) => <span className="text-lg font-bold text-brand-700">{formatTime(r.viewingTime)}</span> },
    { key: "lead", header: "Khách", cell: (r) => <LeadName row={r} /> },
    {
      key: "property",
      header: "Căn nhà",
      cell: (r) => (
        <>
          <p className="font-medium text-slate-800">{r.propertyName}</p>
          <p className="mt-0.5 text-xs text-slate-500">{r.propertyAddress}</p>
        </>
      ),
    },
    { key: "owner", header: "Phụ trách", cell: (r) => <span className="text-slate-700">{r.assignedUserName ?? "Chưa phân công"}</span> },
    { key: "level", header: "AI chấm", cell: (r) => (r.canOpen ? <LevelBadge level={r.leadLevel} /> : null) },
    { key: "status", header: "Trạng thái", cell: (r) => <Status row={r} now={now} /> },
    { key: "action", header: "Thao tác", hideHeader: true, align: "right", cell: reschedule },
  ];

  return (
    <DataTable
      caption={tab === "UPCOMING" ? "Lịch xem nhà sắp tới, chia theo ngày" : "Lịch xem nhà đã qua, chia theo ngày"}
      columns={columns}
      groups={rows === null ? null : groups}
      failed={failed}
      rowKey={(r) => r.id}
      rowHref={(r) => (r.canOpen ? `/admin/leads/${r.leadId}` : null)}
      card={(r) => (
        <>
          <div className="flex items-start justify-between gap-3">
            <LeadName row={r} />
            <span className="text-lg font-bold text-brand-700">{formatTime(r.viewingTime)}</span>
          </div>
          <p className="mt-2 text-sm font-medium text-slate-800">{r.propertyName}</p>
          <p className="text-xs text-slate-500">{r.propertyAddress}</p>
          {r.canOpen && <p className="mt-1 text-xs text-slate-500">Phụ trách: {r.assignedUserName ?? "chưa phân công"}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {r.canOpen && <LevelBadge level={r.leadLevel} />}
            <Status row={r} now={now} />
            <span className="ml-auto">{reschedule(r)}</span>
          </div>
        </>
      )}
      empty={{
        icon: "calendar",
        title: tab === "UPCOMING" ? "Chưa có lịch xem sắp tới" : "Chưa có lịch nào đã qua",
        description: "Khách đặt lịch trên trang web sẽ hiện ở đây.",
      }}
      tabs={
        <TableTabs
          label="Chọn lịch"
          tabs={[
            { value: "UPCOMING", label: "Sắp tới", count: upcoming.length },
            { value: "PAST", label: "Đã qua", count: past.length },
          ]}
          value={tab}
          onChange={setTab}
        />
      }
    />
  );
}

function LeadName({ row }: { row: ScheduleRow }) {
  if (!row.canOpen) return <PersonCell name={row.assignedUserName ?? "?"} sub="Khách của người khác"><span className="font-medium text-slate-700">{slotTitle(row)}</span></PersonCell>;
  return (
    <PersonCell name={row.leadName} sub={row.leadPhone}>
      <Link href={`/admin/leads/${row.leadId}`} className="-my-2.5 flex min-h-11 items-center font-semibold text-slate-900 hover:text-brand-700 sm:my-0 sm:min-h-0">
        {row.leadName}
      </Link>
    </PersonCell>
  );
}

function Status({ row, now }: { row: ScheduleRow; now: number }) {
  if (!row.canOpen) return <span className="text-sm font-medium text-slate-600">{SLOT_LABEL[slotState(row, now)]}</span>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <LeadStatusBadge status={row.leadStatus} />
      {row.viewingStatus && row.viewingStatus !== "NEW" && <span className="text-xs font-medium text-slate-600">{VIEWING_STATUS_LABELS[row.viewingStatus]}</span>}
      {row.propertyStatus === "RESERVED" && row.viewingStatus === "NEW" && <span className="text-xs font-medium text-amber-700">Căn đã có người cọc</span>}
    </div>
  );
}
