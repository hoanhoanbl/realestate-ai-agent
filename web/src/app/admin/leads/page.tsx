"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import AddCustomerModal from "@/components/AddCustomerModal";
import LeadStatusBadge from "@/components/LeadStatusBadge";
import LevelBadge from "@/components/LevelBadge";
import StatusBadge from "@/components/StatusBadge";
import { AiScore, AutomationIcons, LeadProgress } from "@/components/LeadCells";
import {
  Alert,
  Avatar,
  Button,
  DataTable,
  Icon,
  Money,
  PageHeader,
  PersonCell,
  rowActionClass,
  Skeleton,
  TABLE_FIELD,
  TableSearch,
  TableTabs,
  type Column,
} from "@/components/ui";
import {
  formatDateTime,
  getLeads,
  getAssignees,
  type AssigneeOption,
  sourceLabel,
  type Lead,
  type LeadStatus,
  type Level,
} from "@/lib/api";
import { LEADS_QUERY_KEY } from "@/lib/customer";
import { normalizeText } from "@/lib/property";
import { useSession } from "@/lib/auth";
import { formatShort } from "@/lib/time";

type Filter = "ALL" | Level;

const LEVEL_CHIPS: { value: Level; dot: string }[] = [
  { value: "HOT", dot: "bg-red-500" },
  { value: "WARM", dot: "bg-amber-400" },
  { value: "COLD", dot: "bg-sky-400" },
];

function matchesFilter(lead: Lead, filter: Filter): boolean {
  if (filter === "ALL") return true;
  return lead.level === filter;
}

// Còn khách chờ chấm điểm thì tải lại nhanh, không thì thưa hơn
const POLL_PENDING_MS = 5000;
const POLL_IDLE_MS = 20000;

const STATUS_TABS: { value: "ALL" | LeadStatus; label: string }[] = [
  { value: "ALL", label: "Tất cả" },
  { value: "CONSULTING", label: "Đang tư vấn" },
  { value: "NEW", label: "Chờ duyệt" },
  { value: "CONFIRMED", label: "Đã chốt lịch" },
  { value: "VIEWED", label: "Đã xem nhà" },
  { value: "DEPOSIT", label: "Làm hợp đồng" },
  { value: "SIGNED", label: "Đã ký cọc" },
  { value: "LOST", label: "Không mua" },
];

// Thứ tự khi xếp theo cột Tiến độ
const STATUS_ORDER: Record<LeadStatus, number> = { LOST: 0, CONSULTING: 1, NEW: 2, CONFIRMED: 3, VIEWED: 4, DEPOSIT: 5, SIGNED: 6 };
const PAGE_SIZE = 10;

// Giá trị ô "Phụ trách": ALL = mọi người, NONE = chưa phân công, còn lại là id người phụ trách
const OWNER_ALL = "";
const OWNER_NONE = "none";

const LEVELS: Filter[] = LEVEL_CHIPS.map((c) => c.value);
const STATUSES = STATUS_TABS.map((t) => t.value);

function matchesOwner(lead: Lead, owner: string): boolean {
  if (owner === OWNER_ALL) return true;
  if (owner === OWNER_NONE) return lead.assignedUserId == null;
  return lead.assignedUserId === Number(owner);
}

// Tên người phụ trách: quản lý bấm vào để lọc danh sách theo người đó (không mở khách)
function OwnerLink({
  lead,
  name,
  enabled,
  onPick,
  className = "",
}: {
  lead: Lead;
  name: string;
  enabled: boolean;
  onPick: (value: string) => void;
  className?: string;
}) {
  if (!enabled) return <span className={className}>{name}</span>;
  return (
    <button
      type="button"
      onClick={() => onPick(lead.assignedUserId == null ? OWNER_NONE : String(lead.assignedUserId))}
      aria-label={`Chỉ xem khách của ${name}`}
      className={`inline-flex min-h-11 items-center rounded px-1 text-left text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:min-h-0 ${className}`}
    >
      {name}
    </button>
  );
}

function matchesSearch(lead: Lead, query: string): boolean {
  const q = normalizeText(query);
  if (!q) return true;
  return normalizeText(`${lead.name} ${lead.email} ${lead.phone}`).includes(q);
}

// useSearchParams() cần nằm trong Suspense để Next.js không cảnh báo khi build
export default function LeadsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
      <LeadsContent />
    </Suspense>
  );
}

function LeadsContent() {
  const searchParams = useSearchParams();
  // Link từ trang Tổng quan: ?level=HOT, ?filter=VIP_HOT hoặc ?status=NEW
  const levelParam = (searchParams.get("filter") ?? searchParams.get("level")) as Filter | null;
  const statusParam = searchParams.get("status") as "ALL" | LeadStatus | null;

  const filter: Filter = levelParam && LEVELS.includes(levelParam) ? levelParam : "ALL";
  const statusFilter: "ALL" | LeadStatus = statusParam && STATUSES.includes(statusParam) ? statusParam : "ALL";
  // Từ khoá thường là tên hoặc số điện thoại của khách nên không đưa lên địa chỉ
  const [query, setQuery] = useState("");
  // ?them=1: địa chỉ cũ /admin/leads/them chuyển về đây
  const [adding, setAdding] = useState(searchParams.get("them") === "1");
  // Bộ lọc nằm trên địa chỉ: tải lại, bấm Quay lại hoặc mở link từ trang khác vẫn đúng
  const pathname = usePathname();
  const session = useSession();
  const isManager = session?.user.role === "MANAGER";
  const assigneeParam = searchParams.get("assignee");
  const ownerFilter = isManager && assigneeParam && (assigneeParam === OWNER_NONE || /^\d+$/.test(assigneeParam)) ? assigneeParam : OWNER_ALL;
  const setParam = (key: "assignee" | "status" | "level" | "them", value: string) => {
    const next = new URLSearchParams(window.location.search);
    if (key === "level") next.delete("filter");
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  const setOwnerFilter = (value: string) => setParam("assignee", value);
  const closeAdding = () => {
    setAdding(false);
    setParam("them", "");
  };
  // Link "Danh sách khách" ở trang chi tiết quay về đúng bộ lọc này
  const listQuery = searchParams.toString();
  useEffect(() => {
    sessionStorage.setItem(LEADS_QUERY_KEY, listQuery);
  }, [listQuery]);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [assignees, setAssignees] = useState<AssigneeOption[]>([]);
  const owners = useMemo(() => Object.fromEntries(assignees.map((u) => [u.id, u.name])) as Record<number, string>, [assignees]);

  useEffect(() => {
    let active = true;
    getAssignees().then(users => { if (active) setAssignees(users); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const ownerName = (lead: Lead) => lead.assignedUserId ? owners[lead.assignedUserId] ?? `Nhân viên #${lead.assignedUserId}` : "Chưa phân công";

  // Có lead nào đang PENDING (chờ AI chấm điểm) thì tự tải lại thường xuyên hơn
  const hasPending = useMemo(() => leads?.some((l) => l.automationStatus === "PENDING") ?? false, [leads]);

  useEffect(() => {
    let cancelled = false;

    function load() {
      getLeads()
        .then((data) => {
          if (cancelled) return;
          setLeads(data);
          setError(null);
          setUpdatedAt(new Date());
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          setError(e instanceof Error ? e.message : "Lỗi không xác định.");
        });
    }

    const interval = hasPending ? POLL_PENDING_MS : POLL_IDLE_MS;
    const timer = setInterval(load, interval);
    load();

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasPending]);

  // Khách khớp ô tìm và người phụ trách. Số trên tab đếm theo mức đang chọn, số trên mức đếm theo tab đang chọn,
  // nên bấm vào đâu cũng ra đúng số dòng đã ghi
  const base = useMemo(() => (leads ?? []).filter((l) => matchesOwner(l, ownerFilter) && matchesSearch(l, query)), [leads, ownerFilter, query]);
  const tabs = useMemo(() => {
    const pool = base.filter((l) => matchesFilter(l, filter));
    return STATUS_TABS.map((t) => ({ ...t, count: t.value === "ALL" ? pool.length : pool.filter((l) => l.status === t.value).length }));
  }, [base, filter]);
  const inStatus = useMemo(() => base.filter((l) => statusFilter === "ALL" || l.status === statusFilter), [base, statusFilter]);
  const visible = useMemo(() => inStatus.filter((l) => matchesFilter(l, filter)), [inStatus, filter]);

  const columns: Column<Lead>[] = [
    {
      key: "name",
      header: "Khách",
      sort: (l) => l.name,
      className: "min-w-60",
      cell: (l) => (
        <PersonCell
          name={l.name}
          sub={
            <>
              <span className="whitespace-nowrap">{l.phone}</span> ·{" "}
              <span className="whitespace-nowrap" title={formatDateTime(l.createdAt)}>
                {formatShort(l.createdAt)}
              </span>{" "}
              · <span className="whitespace-nowrap">{sourceLabel(l.source)}</span>
            </>
          }
        >
          <Link href={`/admin/leads/${l.id}`} className="font-semibold text-slate-900 hover:text-brand-700">
            {l.name}
          </Link>
        </PersonCell>
      ),
    },
    {
      key: "owner",
      header: "Phụ trách",
      sort: (l) => (l.assignedUserId ? ownerName(l) : null),
      cell: (l) => (
        <span className="flex items-center gap-2">
          {/* Màn hình dưới 1536px nhường chỗ cho tên */}
          {l.assignedUserId != null && (
            <span className="hidden 2xl:block">
              <Avatar name={ownerName(l)} size="sm" />
            </span>
          )}
          <OwnerLink lead={l} name={ownerName(l)} enabled={isManager} onPick={setOwnerFilter} className="font-medium" />
        </span>
      ),
    },
    { key: "budget", header: "Ngân sách", align: "right", sort: (l) => (l.budget === null ? null : Number(l.budget)), cell: (l) => <Money value={l.budget} /> },
    { key: "score", header: "AI chấm và lý do", sort: (l) => l.score, cell: (l) => <AiScore lead={l} /> },
    { key: "auto", header: "Tự động", cell: (l) => <AutomationIcons lead={l} /> },
    { key: "status", header: "Tiến độ", sort: (l) => STATUS_ORDER[l.status], cell: (l) => <LeadProgress status={l.status} /> },
    {
      key: "action",
      header: "Thao tác",
      hideHeader: true,
      align: "right",
      from: "2xl",
      cell: (l) => (
        <Link href={`/admin/leads/${l.id}`} aria-label={`${l.status === "NEW" ? "Xem và duyệt" : "Xem khách"} ${l.name}`} className={rowActionClass("main")}>
          {l.status === "NEW" ? "Xem và duyệt" : "Xem khách"}
        </Link>
      ),
    },
  ];

  return (
    <section>
      <PageHeader
        title="Khách hàng"
        description={
          hasPending
            ? "Điểm và mức do AI chấm. Đang có khách chờ chấm điểm, trang tự cập nhật mỗi 5 giây."
            : "Điểm và mức do AI chấm. Trang tự cập nhật định kỳ."
        }
        actions={
          <>
            {updatedAt && <p className="text-xs text-slate-500">Cập nhật lúc {updatedAt.toLocaleTimeString("vi-VN")}</p>}
            <Button onClick={() => setAdding(true)}>
              <Icon name="plus" className="h-4 w-4" />
              Thêm khách
            </Button>
          </>
        }
      />

      {error && <Alert className="mt-4">{error}</Alert>}
      {notice && <Alert tone="success" className="mt-4">{notice}</Alert>}
      <AddCustomerModal
        open={adding}
        onClose={closeAdding}
        onHandedOff={(message) => {
          closeAdding();
          setNotice(message);
        }}
      />

      <DataTable
        className="mt-5"
        caption="Danh sách khách hàng"
        columns={columns}
        rows={leads === null ? null : visible}
        failed={error !== null}
        rowKey={(l) => l.id}
        rowHref={(l) => `/admin/leads/${l.id}`}
        cardsBelow="xl"
        cardColumns={2}
        card={(l) => <LeadCard lead={l} owner={<OwnerLink lead={l} name={ownerName(l)} enabled={isManager} onPick={setOwnerFilter} className="font-medium" />} />}
        pageSize={PAGE_SIZE}
        unit="khách"
        resetKey={`${statusFilter}|${filter}|${ownerFilter}|${query}`}
        empty={
          leads?.length === 0
            ? { icon: "users", title: "Chưa có khách nào", description: "Khách đặt lịch trên trang web sẽ hiện ở đây." }
            : { title: "Không có khách khớp bộ lọc", description: "Thử xoá từ khoá hoặc chọn mục khác." }
        }
        tabs={<TableTabs label="Lọc theo tiến độ" tabs={tabs} value={statusFilter} onChange={(v) => setParam("status", v === "ALL" ? "" : v)} />}
        toolbar={
          <>
            <TableSearch id="lead-search" label="Tìm theo tên, email, số điện thoại" value={query} onChange={setQuery} />
            {isManager && (
              <select aria-label="Lọc theo người phụ trách" value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} className={`${TABLE_FIELD} max-sm:w-full`}>
                <option value={OWNER_ALL}>Mọi người phụ trách</option>
                <option value={OWNER_NONE}>Chưa phân công</option>
                {[...assignees]
                  .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, "vi") : a.role === "MANAGER" ? -1 : 1))
                  .map((u) => (
                    <option key={u.id} value={String(u.id)}>
                      {u.name}
                      {!u.active ? " (đã khoá)" : u.role === "MANAGER" ? " (quản lý)" : u.acceptingLeads ? "" : " (tạm ngừng nhận)"}
                    </option>
                  ))}
              </select>
            )}
            <div role="group" aria-label="Lọc theo mức AI chấm" className="flex flex-wrap gap-2">
              {LEVEL_CHIPS.map((c) => {
                const active = filter === c.value;
                return (
                  <button
                    key={c.value}
                    type="button"
                    aria-pressed={active}
                    // Bấm lại mức đang chọn thì bỏ lọc
                    onClick={() => setParam("level", active ? "" : c.value)}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-[13px] font-semibold transition sm:min-h-10 ${
                      active ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 text-slate-700 hover:border-brand-500"
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${c.dot}`} />
                    {c.value}
                    <span className={active ? "text-blue-100" : "text-slate-500"}>{inStatus.filter((l) => l.level === c.value).length}</span>
                  </button>
                );
              })}
            </div>
          </>
        }
      />
    </section>
  );
}

// Thẻ của một khách trên màn hình nhỏ hơn 1280px
function LeadCard({ lead, owner }: { lead: Lead; owner: ReactNode }) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <PersonCell name={lead.name} sub={<>{lead.phone} · <Money value={lead.budget} /></>}>
          <Link href={`/admin/leads/${lead.id}`} className="-my-2.5 flex min-h-11 items-center font-semibold text-slate-900 hover:text-brand-700 sm:my-0 sm:min-h-0">
            {lead.name}
          </Link>
        </PersonCell>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="font-bold text-slate-900">{lead.score ?? "–"}</span>
          <LevelBadge level={lead.level} />
        </div>
      </div>
      {lead.reason && <p className="mt-2 line-clamp-2 text-sm text-slate-600">{lead.reason}</p>}
      <p className="mt-2 text-sm text-slate-600">Phụ trách: {owner}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <LeadStatusBadge status={lead.status} />
        <StatusBadge status={lead.automationStatus} />
        <span className="ml-auto text-xs text-slate-500">{formatDateTime(lead.createdAt)}</span>
      </div>
    </>
  );
}
