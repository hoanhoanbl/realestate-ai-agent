"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import ContractStatusBadge from "@/components/ContractStatusBadge";
import {
  Alert,
  CARD,
  DataTable,
  Icon,
  Money,
  PageHeader,
  PersonCell,
  rowActionClass,
  TableSearch,
  TableTabs,
  type Column,
} from "@/components/ui";
import { formatDateTime, formatVnd, getContracts, type ContractRow, type ContractStatus } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { contractCode } from "@/lib/contract";
import { normalizeText } from "@/lib/property";
import { formatShort } from "@/lib/time";

const POLL_MS = 10000;

type Filter = "ALL" | ContractStatus;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "ALL", label: "Tất cả" },
  { value: "PENDING_APPROVAL", label: "Chờ duyệt" },
  { value: "SENT", label: "Chờ khách ký" },
  { value: "SIGNED", label: "Đã ký" },
  { value: "DRAFTING", label: "Đang soạn" },
  { value: "REJECTED", label: "Từ chối" },
  { value: "EXPIRED", label: "Hết hạn" },
  { value: "CANCELLED", label: "Đã huỷ" },
];

// Thứ tự khi xếp theo cột Trạng thái
const STATUS_ORDER: ContractStatus[] = ["DRAFTING", "PENDING_APPROVAL", "SENT", "SIGNED", "REJECTED", "EXPIRED", "CANCELLED"];

function Summary({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone: string }) {
  return (
    <div className={`p-4 ${CARD}`}>
      <p className="text-sm text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone}`}>{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export default function ContractsPage() {
  const [rows, setRows] = useState<ContractRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  const isManager = useSession()?.user.role === "MANAGER";

  useEffect(() => {
    let cancelled = false;
    function load() {
      getContracts()
        .then((data) => {
          if (cancelled) return;
          setRows(data);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!cancelled) setError(e instanceof Error ? e.message : "Lỗi không xác định.");
        });
    }
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const counts = useMemo(() => {
    const result: Record<string, number> = { ALL: rows?.length ?? 0 };
    for (const r of rows ?? []) result[r.status] = (result[r.status] ?? 0) + 1;
    return result;
  }, [rows]);

  const signedTotal = useMemo(
    () => (rows ?? []).filter((r) => r.status === "SIGNED").reduce((sum, r) => sum + Number(r.depositAmount), 0),
    [rows],
  );

  const found = useMemo(() => {
    const q = normalizeText(query);
    return (rows ?? []).filter((r) => !q || normalizeText(`${contractCode(r.id)} ${r.leadName} ${r.propertyName}`).includes(q));
  }, [rows, query]);
  const visible = useMemo(() => found.filter((r) => filter === "ALL" || r.status === filter), [found, filter]);
  // Chỉ hiện tab của trạng thái đang có hợp đồng (và tab đang chọn)
  const tabs = FILTERS.filter((f) => f.value === "ALL" || f.value === filter || (counts[f.value] ?? 0) > 0).map((f) => ({
    ...f,
    count: f.value === "ALL" ? found.length : found.filter((r) => r.status === f.value).length,
  }));

  const columns: Column<ContractRow>[] = [
    {
      key: "code",
      header: "Hợp đồng",
      sort: (r) => r.id,
      cell: (r) => (
        <div className="flex items-center gap-3">
          <span aria-hidden className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-[13px] bg-brand-50 text-brand-700">
            <Icon name="contract" className="h-5 w-5" />
          </span>
          <div>
            <Link href={`/admin/hop-dong/${r.id}`} className="-my-2.5 flex min-h-11 items-center font-bold text-brand-700 hover:underline sm:my-0 sm:min-h-0">
              {contractCode(r.id)}
            </Link>
            <p className="mt-0.5 text-xs text-slate-500" title={formatDateTime(r.createdAt)}>
              Tạo {formatShort(r.createdAt)}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "lead",
      header: "Khách",
      sort: (r) => r.leadName,
      cell: (r) => (
        <PersonCell name={r.leadName} size="sm">
          <Link href={`/admin/leads/${r.leadId}`} className="inline-flex min-h-11 items-center font-semibold text-slate-900 hover:text-brand-700 hover:underline sm:min-h-0">
            {r.leadName}
          </Link>
        </PersonCell>
      ),
    },
    { key: "property", header: "Căn nhà", sort: (r) => r.propertyName, cell: (r) => <span className="font-medium text-slate-800">{r.propertyName}</span> },
    { key: "deposit", header: "Tiền cọc", align: "right", sort: (r) => Number(r.depositAmount), cell: (r) => <Money value={r.depositAmount} /> },
    {
      key: "status",
      header: "Trạng thái",
      sort: (r) => STATUS_ORDER.indexOf(r.status),
      cell: (r) => (
        <>
          <ContractStatusBadge status={r.status} />
          {r.signedAt && (
            <p className="mt-1 text-xs text-slate-500" title={formatDateTime(r.signedAt)}>
              Ký {formatShort(r.signedAt)}
            </p>
          )}
        </>
      ),
    },
    {
      key: "action",
      header: "Thao tác",
      hideHeader: true,
      align: "right",
      cell: (r) => (
        <span className="inline-flex gap-1.5">
          {(r.status === "SIGNED" || r.status === "CANCELLED") && (
            <Link href={`/admin/hop-dong/${r.id}/in`} target="_blank" title="In / Lưu PDF" aria-label={`In hoặc lưu PDF ${contractCode(r.id)}`} className={rowActionClass()}>
              <Icon name="printer" className="h-4 w-4" /> In
            </Link>
          )}
          <Link href={`/admin/hop-dong/${r.id}`} aria-label={`${isManager && r.status === "PENDING_APPROVAL" ? "Xem và duyệt" : "Xem"} ${contractCode(r.id)}`} className={rowActionClass("main")}>
            {isManager && r.status === "PENDING_APPROVAL" ? "Xem và duyệt" : "Xem"}
          </Link>
        </span>
      ),
    },
  ];

  return (
    <section>
      <PageHeader
        title="Hợp đồng đặt cọc"
        description="Tạo hợp đồng từ trang chi tiết của khách đã xem nhà. AI soạn và rà soát, quản lý duyệt, khách ký online."
      />

      {rows !== null && (
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <Summary label="Chờ quản lý duyệt" value={counts.PENDING_APPROVAL ?? 0} tone={(counts.PENDING_APPROVAL ?? 0) > 0 ? "text-amber-600" : "text-slate-900"} />
          <Summary label="Đã gửi, chờ khách ký" value={counts.SENT ?? 0} tone="text-blue-600" />
          <Summary label="Tiền cọc đã ký" value={formatVnd(signedTotal)} hint={`${counts.SIGNED ?? 0} hợp đồng`} tone="text-emerald-600" />
        </div>
      )}

      {error && <Alert className="mt-4">{error}</Alert>}

      <DataTable
        className="mt-5"
        caption="Danh sách hợp đồng đặt cọc"
        columns={columns}
        rows={rows === null ? null : visible}
        failed={error !== null}
        rowKey={(r) => r.id}
        rowHref={(r) => `/admin/hop-dong/${r.id}`}
        pageSize={10}
        unit="hợp đồng"
        resetKey={`${filter}|${query}`}
        empty={{
          icon: "contract",
          title: rows?.length === 0 ? "Chưa có hợp đồng nào" : "Không có hợp đồng khớp bộ lọc",
          description: rows?.length === 0 ? "Mở một khách đã xem nhà rồi bấm Tạo hợp đồng đặt cọc." : "Thử xoá từ khoá hoặc chọn mục khác.",
        }}
        tabs={<TableTabs label="Lọc theo trạng thái" tabs={tabs} value={filter} onChange={setFilter} />}
        toolbar={<TableSearch id="contract-search" label="Tìm theo mã, tên khách, căn nhà" value={query} onChange={setQuery} />}
      />
    </section>
  );
}
