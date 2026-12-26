"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  getAdminProperties,
  PROPERTY_STATUS_LABELS,
  updateProperty,
  type Property,
  type PropertyStatus,
} from "@/lib/api";
import PropertyFormModal from "@/components/PropertyFormModal";
import PropertyImage from "@/components/PropertyImage";
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Icon,
  Money,
  PageHeader,
  rowActionClass,
  TABLE_FIELD,
  TableSearch,
  TableTabs,
  useConfirm,
  type BadgeTone,
  type Column,
} from "@/components/ui";
import { useSession } from "@/lib/auth";
import { matchesQuery, TYPE_LABELS, typeLabel } from "@/lib/property";

type StatusFilter = "ALL" | PropertyStatus;

const STATUS_TABS: StatusFilter[] = ["ALL", "AVAILABLE", "RESERVED", "SOLD", "HIDDEN"];
const STATUS_TONES: Record<PropertyStatus, BadgeTone> = { AVAILABLE: "green", RESERVED: "amber", SOLD: "purple", HIDDEN: "neutral" };

function StatusLabel({ property }: { property: Property }) {
  const status = property.status as PropertyStatus;
  return <Badge tone={STATUS_TONES[status] ?? "neutral"}>{PROPERTY_STATUS_LABELS[status] ?? status}</Badge>;
}

export default function PropertiesAdminPage() {
  const session = useSession();
  const [items, setItems] = useState<Property[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  // null = đóng popup, "new" = thêm mới, còn lại là căn đang sửa
  const [editing, setEditing] = useState<Property | "new" | null>(null);
  const { ask, dialog } = useConfirm();
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [type, setType] = useState("ALL");
  const [query, setQuery] = useState("");

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    getAdminProperties()
      .then((data) => {
        if (!cancelled) {
          setItems(data);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Lỗi không xác định.");
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const found = useMemo(() => (items ?? []).filter((p) => (type === "ALL" || p.type === type) && matchesQuery(p, query)), [items, type, query]);
  const visible = useMemo(() => found.filter((p) => status === "ALL" || p.status === status), [found, status]);

  if (session && session.user.role !== "MANAGER") {
    return (
      <Alert tone="warning">Chỉ quản lý được thêm, sửa hoặc ẩn căn nhà.</Alert>
    );
  }

  // Đổi trạng thái căn. RESERVED do hợp đồng cọc quyết định nên không có nút; backend báo lỗi nếu còn hợp đồng.
  async function changeStatus(p: Property, next: PropertyStatus) {
    const open = p.openViewings ?? 0;
    const question = {
      HIDDEN: {
        title: "Ẩn căn này khỏi trang khách?",
        description: p.name,
        note: open > 0 ? `Căn còn ${open} lịch xem đang chờ. Ẩn căn không huỷ các lịch này, hãy báo khách nếu không cho xem nữa.` : undefined,
        confirmLabel: "Ẩn căn",
        icon: "eyeOff" as const,
      },
      SOLD: {
        title: "Đánh dấu đã bán?",
        description: `${p.name}. Căn sẽ không còn trong danh sách ở trang khách.`,
        note: open > 0 ? `${open} lịch xem đang chờ của khách khác sẽ bị huỷ, khách có email được báo ngay.` : undefined,
        confirmLabel: "Đã bán",
        icon: "check" as const,
        tone: "green" as const,
      },
      AVAILABLE: null,
      RESERVED: null,
    }[next];
    if (question && !(await ask(question))) return;
    setError(null);
    setMessage(null);
    setBusyId(p.id);
    try {
      const { cancelledViewings = 0 } = await updateProperty(p.id, { status: next });
      setMessage(
        next === "HIDDEN"
          ? `Đã ẩn ${p.name}.`
          : next === "SOLD"
            ? `Đã đánh dấu ${p.name} là đã bán.${cancelledViewings > 0 ? ` Đã huỷ ${cancelledViewings} lịch xem của khách khác.` : ""}`
            : `${p.name} đã hiện lại ở trang khách.`,
      );
      reload();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Thao tác thất bại.");
    } finally {
      setBusyId(null);
    }
  }

  // Nút thao tác của một căn: dùng chung cho thẻ (điện thoại) và bảng (máy tính)
  const rowActions = (p: Property) => (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      {p.status === "AVAILABLE" && (
        <button type="button" className={rowActionClass()} disabled={busyId !== null} aria-label={`Ẩn ${p.name}`} onClick={() => changeStatus(p, "HIDDEN")}>
          Ẩn
        </button>
      )}
      {p.status === "HIDDEN" && (
        <button type="button" className={rowActionClass()} disabled={busyId !== null} aria-label={`Hiện lại ${p.name}`} onClick={() => changeStatus(p, "AVAILABLE")}>
          Hiện lại
        </button>
      )}
      {p.status === "RESERVED" && (
        <button
          type="button"
          className={`${rowActionClass()} disabled:cursor-not-allowed disabled:opacity-60`}
          disabled={busyId !== null || !!p.sellBlockedReason}
          aria-label={`Đánh dấu đã bán ${p.name}`}
          onClick={() => changeStatus(p, "SOLD")}
        >
          Đã bán
        </button>
      )}
      <button type="button" className={rowActionClass("main")} aria-label={`Sửa ${p.name}`} onClick={() => setEditing(p)}>
        Sửa
      </button>
      {p.status === "RESERVED" && p.sellBlockedReason && (
        <span className="w-full max-w-64 whitespace-normal text-right text-xs text-slate-600">Chưa bán được: {p.sellBlockedReason}.</span>
      )}
    </span>
  );

  const rooms = (p: Property) => p.panoramas?.length ?? 0;
  const columns: Column<Property>[] = [
    {
      key: "name",
      header: "Căn nhà",
      sort: (p) => p.name,
      cell: (p) => (
        <div className="flex items-center gap-3">
          <PropertyImage property={p} showType={false} className="h-[50px] w-[68px] shrink-0 rounded-[11px]" />
          <div className="min-w-0">
            <p className="font-semibold text-slate-900">{p.name}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              #{p.id} · {p.address}
              {rooms(p) > 0 && <span className="font-medium text-brand-700"> · 360°: {rooms(p)} phòng</span>}
            </p>
          </div>
        </div>
      ),
    },
    { key: "type", header: "Loại", sort: (p) => typeLabel(p.type), cell: (p) => typeLabel(p.type) },
    { key: "price", header: "Giá", align: "right", sort: (p) => Number(p.price), cell: (p) => <Money value={p.price} /> },
    { key: "area", header: "Diện tích", align: "right", sort: (p) => Number(p.area), cell: (p) => <span className="whitespace-nowrap">{Number(p.area)} m²</span> },
    { key: "status", header: "Trạng thái", sort: (p) => STATUS_TABS.indexOf(p.status as StatusFilter), cell: (p) => <StatusLabel property={p} /> },
    { key: "action", header: "Thao tác", hideHeader: true, align: "right", cell: rowActions },
  ];

  return (
    <section>
      <PageHeader
        title="Quản lý nhà"
        description="Căn bị ẩn hoặc đã bán không hiện ở trang khách. Căn đang giữ cọc vẫn hiện nhưng không nhận đặt lịch."
        actions={
          <Button onClick={() => setEditing("new")}>
            <Icon name="plus" className="h-4 w-4" />
            Thêm căn nhà
          </Button>
        }
      />

      {error && <Alert className="mt-4">{error}</Alert>}
      {message && <Alert tone="success" className="mt-4">{message}</Alert>}

      <PropertyFormModal
        target={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setError(null);
          setMessage(editing === "new" ? "Đã thêm căn nhà." : "Đã lưu thông tin căn nhà.");
          reload();
        }}
      />
      {dialog}

      <DataTable
        className="mt-5"
        caption="Danh sách căn nhà"
        columns={columns}
        rows={items === null ? null : visible}
        failed={error !== null}
        rowKey={(p) => p.id}
        muted={(p) => p.status === "HIDDEN" || p.status === "SOLD"}
        card={(p) => <PropertyRowCard property={p} actions={rowActions(p)} />}
        pageSize={10}
        unit="căn"
        resetKey={`${status}|${type}|${query}`}
        empty={
          items?.length === 0
            ? { icon: "home", title: "Chưa có căn nhà nào", description: "Bấm Thêm căn nhà để đăng căn đầu tiên." }
            : { title: "Không có căn khớp bộ lọc", description: "Thử xoá từ khoá hoặc chọn mục khác." }
        }
        tabs={
          <TableTabs
            label="Lọc theo trạng thái"
            tabs={STATUS_TABS.map((v) => ({
              value: v,
              label: v === "ALL" ? "Tất cả" : PROPERTY_STATUS_LABELS[v],
              count: v === "ALL" ? found.length : found.filter((p) => p.status === v).length,
            }))}
            value={status}
            onChange={setStatus}
          />
        }
        toolbar={
          <>
            <TableSearch id="property-search" label="Tìm theo tên căn, địa chỉ" value={query} onChange={setQuery} />
            <select aria-label="Lọc theo loại nhà" value={type} onChange={(e) => setType(e.target.value)} className={`${TABLE_FIELD} max-sm:w-full`}>
              <option value="ALL">Mọi loại nhà</option>
              {Object.entries(TYPE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </>
        }
      />
    </section>
  );
}

// Điện thoại: mỗi căn một thẻ
function PropertyRowCard({ property: p, actions }: { property: Property; actions: ReactNode }) {
  const rooms = p.panoramas?.length ?? 0;
  return (
    <>
      <div className="flex gap-3">
        <PropertyImage property={p} showType={false} className="h-20 w-24 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-snug text-slate-900">{p.name}</p>
          <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">{p.address}</p>
          <p className="mt-1 text-sm text-slate-600">
            <Money value={p.price} /> · {Number(p.area)} m² · {typeLabel(p.type)}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="mr-auto flex items-center gap-2 text-xs text-slate-600">
          <StatusLabel property={p} />
          {rooms > 0 && <>360°: {rooms} phòng</>}
        </span>
        {actions}
      </div>
    </>
  );
}
