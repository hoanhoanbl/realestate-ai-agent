"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Alert, Avatar, Badge, Button, CARD, DataTable, EmptyState, Icon, PageHeader, Skeleton, type Column } from "@/components/ui";
import { useSession } from "@/lib/auth";
import { getTeamStats, type TeamOwner, type TeamPeriod, type TeamStats } from "@/lib/api";

const PERIODS: { value: TeamPeriod; label: string }[] = [
  { value: "now", label: "Hiện tại" },
  { value: "week", label: "Tuần này" },
  { value: "month", label: "Tháng này" },
];

// Cột "Hiện tại": mỗi cột là một trạng thái khách đang mở; status dùng cho link sang danh sách khách
const OPEN_COLUMNS = [
  { key: "CONSULTING", label: "Đang tư vấn", tone: "sky" },
  { key: "NEW", label: "Chờ duyệt", tone: "amber" },
  { key: "CONFIRMED", label: "Đã chốt lịch", tone: "blue" },
  { key: "VIEWED", label: "Đã xem nhà", tone: "violet" },
  { key: "DEPOSIT", label: "Đang cọc", tone: "good" },
] as const;

const COUNT_TONES = {
  sky: "bg-sky-100 text-sky-800",
  amber: "bg-amber-100 text-amber-800",
  blue: "bg-blue-100 text-blue-800",
  violet: "bg-violet-100 text-violet-800",
  good: "bg-emerald-100 text-emerald-800",
  bad: "bg-rose-100 text-rose-800",
} as const;

type NumberCell = { label: string; value: number; status?: string; tone?: keyof typeof COUNT_TONES };

// Danh sách khách của một người: /admin/leads?assignee=<id|none>&status=<STATUS>
function leadsHref(owner: TeamOwner, status?: string): string {
  const q = new URLSearchParams({ assignee: owner.id == null ? "none" : String(owner.id) });
  if (status) q.set("status", status);
  return `/admin/leads?${q.toString()}`;
}

function periodOf(raw: string | null): TeamPeriod {
  return raw === "week" || raw === "month" ? raw : "now";
}

// useSearchParams cần nằm trong Suspense
export default function TeamPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
      <TeamContent />
    </Suspense>
  );
}

function TeamContent() {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const period = periodOf(searchParams.get("period"));
  const isManager = session?.user.role === "MANAGER";

  const [loaded, setLoaded] = useState<TeamStats | null>(null);
  // Số của kỳ cũ không hiện dưới tiêu đề kỳ mới: kỳ chưa tải xong thì coi như chưa có dữ liệu
  const data = loaded && loaded.period === period ? loaded : null;
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const retry = useCallback(() => {
    setError(null);
    setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (!isManager) return;
    let cancelled = false;
    getTeamStats(period)
      .then((d) => {
        if (cancelled) return;
        setLoaded(d);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Lỗi không xác định.");
      });
    return () => {
      cancelled = true;
    };
  }, [period, isManager, version]);

  if (session && session.user.role !== "MANAGER") {
    return <Alert tone="warning">Chỉ quản lý được xem trang Đội sale.</Alert>;
  }

  function choose(next: TeamPeriod) {
    const q = new URLSearchParams(searchParams.toString());
    if (next === "now") q.delete("period");
    else q.set("period", next);
    const qs = q.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  return (
    <section>
      <PageHeader
        title="Đội sale"
        description={
          period === "now"
            ? "Mỗi sale đang giữ bao nhiêu khách chưa xong và khách nào cần để ý ngay."
            : `Kết quả của từng sale ${period === "week" ? "trong tuần này" : "trong tháng này"}, tính theo người đang phụ trách khách.`
        }
        actions={<PeriodSwitch value={period} onChange={choose} />}
      />
      {data?.from && (
        <p className="mt-1 text-xs text-slate-500">
          Từ {new Date(data.from).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} đến hiện tại (giờ Việt Nam)
        </p>
      )}

      {error && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Alert className="flex-1">{error}</Alert>
          <Button variant="secondary" onClick={retry}>
            Thử lại
          </Button>
        </div>
      )}

      {!data && !error && <TeamSkeleton />}

      {data && data.owners.length === 0 && (
        <EmptyState
          className="mt-4"
          title="Chưa có nhân viên sale"
          description="Tạo tài khoản sale ở trang Tài khoản để bắt đầu chia khách."
          action={
            <Link href="/admin/tai-khoan" className="text-sm font-medium text-brand-700 hover:underline">
              Mở trang Tài khoản
            </Link>
          }
        />
      )}

      {data && data.owners.length > 0 && (
        <>
          <Kpis data={data} />
          <TeamTable data={data} />
        </>
      )}
    </section>
  );
}

function PeriodSwitch({ value, onChange }: { value: TeamPeriod; onChange: (p: TeamPeriod) => void }) {
  return (
    <div role="group" aria-label="Chọn kỳ xem" className="inline-flex rounded-lg bg-white p-1 ring-1 ring-slate-200">
      {PERIODS.map((p) => (
        <button
          key={p.value}
          type="button"
          aria-pressed={value === p.value}
          onClick={() => onChange(p.value)}
          className={`min-h-11 rounded-md px-3.5 text-sm font-medium transition sm:min-h-9 ${
            value === p.value ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50"
          }`}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

function Kpis({ data }: { data: TeamStats }) {
  const t = data.totals;
  const cards =
    data.period === "now"
      ? [
          { label: "Khách đang mở", value: String(t.open.total) },
          { label: "Trễ phản hồi (quá hạn, chưa ai trả lời)", value: String(t.overdue), alert: t.overdue > 0 },
          { label: "Im quá 7 ngày (không ai đụng tới)", value: String(t.idle), warn: t.idle > 0 },
          { label: "Sale đang nhận khách", value: `${data.acceptingSales}/${data.totalSales}` },
        ]
      : [
          { label: "Khách mới được chia", value: String(t.assigned) },
          { label: "Đã xem nhà", value: String(t.attended) },
          { label: "Ký hợp đồng cọc", value: String(t.signed) },
          { label: "Không mua", value: String(t.lost), alert: t.lost > 0 },
        ];
  return (
    <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
      {cards.map((c) => (
        <div key={c.label} className={`p-4 ${CARD}`}>
          <dt className="text-xs text-slate-500">{c.label}</dt>
          <dd
            className={`mt-1 flex items-center gap-1.5 text-2xl font-bold ${
              c.alert ? "text-rose-700" : c.warn ? "text-amber-700" : "text-slate-900"
            }`}
          >
            {(c.alert || c.warn) && <Icon name={c.alert ? "alert" : "clock"} className="h-5 w-5" />}
            {c.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// Dòng số liệu của một người theo kỳ đang chọn
function cellsFor(o: TeamOwner, period: TeamPeriod): NumberCell[] {
  if (period === "now") {
    return [
      ...OPEN_COLUMNS.map((c) => ({ label: c.label, value: o.open[c.key], status: c.key, tone: c.tone })),
      { label: "Tổng đang mở", value: o.open.total },
    ];
  }
  return [
    { label: "Khách mới được chia", value: o.assigned },
    { label: "Đã xem nhà", value: o.attended },
    { label: "Ký cọc", value: o.signed, status: "SIGNED", tone: "good" },
    { label: "Không mua", value: o.lost, status: "LOST", tone: "bad" },
  ];
}

// Số khách: bấm được khi lớn hơn 0, mở danh sách khách của người đó (kèm trạng thái nếu số thuộc một trạng thái)
function Count({ owner, cell }: { owner: TeamOwner; cell: NumberCell }) {
  if (cell.value === 0) {
    return (
      <span className="text-slate-500" aria-label={`${owner.name}: không có khách ${cell.label.toLowerCase()}`}>
        0
      </span>
    );
  }
  const tone = cell.tone ? COUNT_TONES[cell.tone] : "text-slate-900 hover:bg-slate-100";
  return (
    <Link
      href={leadsHref(owner, cell.status)}
      aria-label={`${owner.name}: ${cell.value} khách ${cell.label.toLowerCase()}, mở danh sách`}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-[15px] font-bold underline-offset-2 transition hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500 md:min-h-8 md:min-w-9 ${tone}`}
    >
      {cell.value}
    </Link>
  );
}

function Flags({ owner }: { owner: TeamOwner }) {
  if (owner.overdue === 0 && owner.idle === 0) return <span className="text-slate-500">Không có</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {owner.overdue > 0 && (
        <Link href={leadsHref(owner)} className="inline-flex min-h-11 items-center md:min-h-0" aria-label={`${owner.name}: ${owner.overdue} khách trễ phản hồi, mở danh sách`}>
          <Badge tone="red" className="gap-1">
            <Icon name="alert" className="h-3.5 w-3.5" />
            {owner.overdue} trễ phản hồi
          </Badge>
        </Link>
      )}
      {owner.idle > 0 && (
        <Link href={leadsHref(owner)} className="inline-flex min-h-11 items-center md:min-h-0" aria-label={`${owner.name}: ${owner.idle} khách im quá 7 ngày, mở danh sách`}>
          <Badge tone="amber" className="gap-1">
            <Icon name="clock" className="h-3.5 w-3.5" />
            {owner.idle} im quá 7 ngày
          </Badge>
        </Link>
      )}
    </div>
  );
}

function AcceptingBadge({ owner }: { owner: TeamOwner }) {
  if (owner.acceptingLeads == null) return null;
  return owner.acceptingLeads ? <Badge tone="green">Đang nhận khách</Badge> : <Badge tone="neutral">Tạm ngừng nhận</Badge>;
}

function OwnerName({ owner }: { owner: TeamOwner }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar name={owner.name} />
      <div className="min-w-0">
        <Link href={leadsHref(owner)} className="flex min-h-11 items-center font-semibold text-slate-900 hover:text-brand-700 hover:underline md:min-h-0">
          {owner.name}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500">
            {owner.role === "SALE" ? "Sale" : owner.role === "MANAGER" ? "Nhận khách khi không còn sale nào nhận" : "Khách chưa giao cho ai"}
          </span>
          <AcceptingBadge owner={owner} />
        </div>
      </div>
    </div>
  );
}

function groups(data: TeamStats) {
  return [
    { key: "sale", rows: data.owners.filter((o) => o.role === "SALE") },
    { key: "other", title: "Ngoài đội sale", rows: data.owners.filter((o) => o.role !== "SALE") },
  ].filter((g) => g.rows.length > 0);
}

function signedShare(o: TeamOwner): number | null {
  return o.assigned > 0 ? o.signed / o.assigned : null;
}

function rate(o: TeamOwner): string {
  const share = signedShare(o);
  return share === null ? "—" : `${Math.round(share * 100)}%`;
}

function TeamTable({ data }: { data: TeamStats }) {
  const now = data.period === "now";
  // Cột số giống nhau ở mọi dòng nên lấy tên cột từ người đầu tiên
  const heads = cellsFor(data.owners[0], data.period).map((c) => c.label);
  const columns: Column<TeamOwner>[] = [
    { key: "owner", header: "Người phụ trách", sort: (o) => o.name, cell: (o) => <OwnerName owner={o} /> },
    ...heads.map(
      (label, i): Column<TeamOwner> => ({
        key: label,
        header: label,
        align: "center",
        sort: (o) => cellsFor(o, data.period)[i].value,
        cell: (o) => <Count owner={o} cell={cellsFor(o, data.period)[i]} />,
      }),
    ),
    now
      ? { key: "flags", header: "Cần chú ý", sort: (o) => o.overdue * 1000 + o.idle, cell: (o) => <Flags owner={o} /> }
      : { key: "rate", header: "Tỉ lệ ký / khách mới", align: "right", sort: signedShare, cell: (o) => <span className="font-semibold text-slate-900">{rate(o)}</span> },
  ];
  return (
    <DataTable
      // Đổi kỳ là đổi hẳn bộ cột: dựng lại bảng để bỏ thứ tự xếp của kỳ cũ
      key={data.period}
      className="mt-4"
      caption={`${now ? "Khách đang mở của từng người phụ trách" : "Kết quả của từng người phụ trách trong kỳ"}. Bấm tên hoặc một số để mở danh sách khách.`}
      columns={columns}
      groups={groups(data)}
      rowKey={(o) => o.id ?? "none"}
      rowHref={(o) => leadsHref(o)}
      card={(o) => <TeamCard owner={o} period={data.period} />}
    />
  );
}

// Điện thoại: mỗi người một thẻ, cùng số liệu và liên kết như bảng
function TeamCard({ owner, period }: { owner: TeamOwner; period: TeamPeriod }) {
  return (
    <>
      <OwnerName owner={owner} />
      <dl className="mt-3 grid grid-cols-3 gap-x-2 gap-y-1 text-center">
        {cellsFor(owner, period).map((c) => (
          <div key={c.label}>
            <dt className="text-xs text-slate-500">{c.label}</dt>
            <dd>
              <Count owner={owner} cell={c} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 border-t border-slate-200 pt-3 text-sm">
        {period === "now" ? (
          <Flags owner={owner} />
        ) : (
          <p className="text-slate-600">
            Tỉ lệ ký / khách mới: <span className="font-semibold text-slate-900">{rate(owner)}</span>
          </p>
        )}
      </div>
    </>
  );
}

function TeamSkeleton() {
  return (
    <div aria-busy="true" aria-label="Đang tải số liệu đội sale">
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-20 rounded-xl" />
        ))}
      </div>
      <div className="mt-4 space-y-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-14 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
