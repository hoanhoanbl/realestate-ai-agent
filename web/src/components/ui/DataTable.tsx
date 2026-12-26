"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import Icon, { type IconName } from "./Icon";
import Skeleton from "./Skeleton";

// Bảng dùng chung của khu quản trị (docs/giao-dien-web.md mục 1). Mọi danh sách dạng bảng ở admin dùng component này,
// không tự viết <table> ở từng trang. Màu và chuyển động nằm ở nhóm class .adm-table trong globals.css.

export type SortValue = string | number | null | undefined;

export interface Column<T> {
  key: string;
  header: string;
  // Cột nút bấm: tiêu đề chỉ dành cho trình đọc màn hình
  hideHeader?: boolean;
  align?: "left" | "right" | "center";
  cell: (row: T) => ReactNode;
  // Có hàm này thì tiêu đề cột bấm được để sắp xếp
  sort?: (row: T) => SortValue;
  // Cột phụ: chỉ hiện từ cỡ màn hình này trở lên
  from?: "xl" | "2xl";
  className?: string;
}

export interface RowGroup<T> {
  key: string;
  title?: ReactNode;
  rows: T[];
}

export interface TableTab<V extends string> {
  value: V;
  label: string;
  count?: number;
}

interface DataTableProps<T> {
  // Tên bảng cho trình đọc màn hình
  caption: string;
  columns: Column<T>[];
  // null = đang tải
  rows?: T[] | null;
  // Thay cho rows khi cần chia nhóm (đội sale, lịch theo ngày). Bảng chia nhóm không phân trang
  groups?: RowGroup<T>[] | null;
  rowKey: (row: T) => string | number;
  // Cả dòng bấm được để mở trang này; ô đầu vẫn phải có <Link> để dùng được bằng bàn phím
  // null: dòng này không mở được
  rowHref?: (row: T) => string | null;
  muted?: (row: T) => boolean;
  // Màn hình hẹp hơn cỡ này thì hiện dạng thẻ. "none": luôn là bảng (chỉ cho bảng ít cột)
  cardsBelow?: "none" | "md" | "xl";
  // Nội dung thẻ. Không truyền thì tự ghép từ các cột
  card?: (row: T) => ReactNode;
  cardColumns?: 1 | 2;
  // Các khối phía trên bảng, nằm chung khung
  tabs?: ReactNode;
  toolbar?: ReactNode;
  // Dòng tổng cuối bảng: các <tr>
  foot?: ReactNode;
  empty?: { title: string; description?: string; icon?: IconName };
  // Số dòng mỗi trang; unit là đơn vị trong câu "Hiện 1–10 trên 23 khách"
  pageSize?: number;
  unit?: string;
  // Đổi giá trị này (bộ lọc, từ khoá) thì về trang 1
  resetKey?: string;
  // Tải lỗi: không hiện khung xương chờ
  failed?: boolean;
  // Không vẽ khung ngoài: dùng khi bảng nằm trong một thẻ có sẵn
  bare?: boolean;
  className?: string;
}

const ALIGN = { left: "text-left", right: "text-right", center: "text-center" } as const;
const FROM = { xl: "hidden xl:table-cell", "2xl": "hidden 2xl:table-cell" } as const;
const SPLIT = {
  none: { table: "", cards: "hidden" },
  md: { table: "hidden md:block", cards: "md:hidden" },
  xl: { table: "hidden xl:block", cards: "xl:hidden" },
} as const;

// Dòng vào lần lượt, tối đa 12 bước để bảng dài không phải chờ
const step = (i: number) => ({ "--i": Math.min(i, 12) }) as CSSProperties;

function compare(a: SortValue, b: SortValue, dir: 1 | -1): number {
  // Ô trống luôn nằm cuối, dù xếp tăng hay giảm
  const emptyA = a === null || a === undefined || a === "";
  const emptyB = b === null || b === undefined || b === "";
  if (emptyA || emptyB) return emptyA && emptyB ? 0 : emptyA ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return (a - b) * dir;
  return String(a).localeCompare(String(b), "vi", { numeric: true }) * dir;
}

export default function DataTable<T>({
  caption,
  columns,
  rows,
  groups,
  rowKey,
  rowHref,
  muted,
  cardsBelow = "md",
  card,
  cardColumns = 1,
  tabs,
  toolbar,
  foot,
  empty,
  pageSize,
  unit = "dòng",
  resetKey = "",
  failed = false,
  bare = false,
  className = "",
}: DataTableProps<T>) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  // Nhớ trang kèm bộ lọc: bộ lọc đổi thì trang đã nhớ hết hiệu lực, tự về trang đầu
  const [paging, setPaging] = useState({ key: resetKey, page: 0 });

  const source = useMemo<RowGroup<T>[] | null>(() => {
    if (groups !== undefined) return groups;
    return rows ? [{ key: "all", rows }] : null;
  }, [groups, rows]);

  const sorted = useMemo(() => {
    const by = sort && columns.find((c) => c.key === sort.key)?.sort;
    if (!source || !sort || !by) return source;
    return source.map((g) => ({ ...g, rows: [...g.rows].sort((a, b) => compare(by(a), by(b), sort.dir)) }));
  }, [source, sort, columns]);

  const total = sorted?.reduce((n, g) => n + g.rows.length, 0) ?? 0;
  const pages = pageSize && groups === undefined ? Math.max(1, Math.ceil(total / pageSize)) : 1;
  const page = paging.key === resetKey ? Math.min(paging.page, pages - 1) : 0;
  const first = pages > 1 ? page * (pageSize ?? 0) : 0;
  const shown = pages > 1 ? sorted?.map((g) => ({ ...g, rows: g.rows.slice(first, first + (pageSize ?? 0)) })) : sorted;
  const shownCount = shown?.reduce((n, g) => n + g.rows.length, 0) ?? 0;

  // Bấm tiêu đề: lần 1 xếp (số: lớn trước, chữ: A trước), lần 2 đảo chiều, lần 3 về thứ tự gốc
  function toggleSort(col: Column<T>) {
    const sample = source?.flatMap((g) => g.rows).map((r) => col.sort?.(r)).find((v) => v !== null && v !== undefined);
    const start: 1 | -1 = typeof sample === "number" ? -1 : 1;
    setSort((cur) => (cur?.key !== col.key ? { key: col.key, dir: start } : cur.dir === start ? { key: col.key, dir: start === 1 ? -1 : 1 } : null));
    setPaging({ key: resetKey, page: 0 });
  }

  function goTo(next: number) {
    setPaging({ key: resetKey, page: next });
    const root = rootRef.current;
    if (root && root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: "start" });
  }

  // Bấm vào chỗ trống của dòng thì mở; nút, link, ô nhập trong dòng và chữ đang bôi đen thì để nguyên
  function openRow(e: MouseEvent<HTMLElement>, row: T) {
    if (!rowHref || e.defaultPrevented) return;
    if ((e.target as HTMLElement).closest("a,button,input,select,textarea,label,form,[data-no-row-click]")) return;
    if (window.getSelection()?.toString()) return;
    const href = rowHref(row);
    if (!href) return;
    if (e.ctrlKey || e.metaKey) window.open(href, "_blank", "noopener");
    else router.push(href);
  }

  const split = SPLIT[cardsBelow];
  const cellClass = (c: Column<T>) => `${ALIGN[c.align ?? "left"]} ${c.from ? FROM[c.from] : ""} ${c.className ?? ""}`;

  return (
    <div ref={rootRef} className={`${bare ? "" : "adm-panel"} scroll-mt-20 ${className}`}>
      {tabs}
      {toolbar && <div className="flex flex-wrap items-center gap-2.5 px-3 py-3 sm:px-4">{toolbar}</div>}

      {source === null && !failed && (
        <div className="space-y-3 border-t border-slate-200 p-4" role="status" aria-label="Đang tải dữ liệu">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 rounded-xl" />
          ))}
        </div>
      )}

      {source !== null && total === 0 && (
        <div className="flex flex-col items-center border-t border-slate-200 px-6 py-12 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-700">
            <Icon name={empty?.icon ?? "search"} className="h-7 w-7" />
          </span>
          <p className="mt-3 font-semibold text-slate-900">{empty?.title ?? "Chưa có dữ liệu"}</p>
          {empty?.description && <p className="mt-1 max-w-md text-sm text-slate-500">{empty.description}</p>}
        </div>
      )}

      {shown && total > 0 && (
        <>
          <div className={`overflow-x-auto ${split.table}`}>
            <table className="adm-table">
              <caption className="sr-only">{caption}</caption>
              <thead>
                <tr>
                  {columns.map((c) => {
                    const dir = sort?.key === c.key ? sort.dir : 0;
                    return (
                      <th key={c.key} scope="col" className={cellClass(c)} aria-sort={c.sort ? (dir === 1 ? "ascending" : dir === -1 ? "descending" : "none") : undefined}>
                        {c.sort ? (
                          <button type="button" className="adm-sort" data-dir={dir || undefined} onClick={() => toggleSort(c)}>
                            {c.header}
                            <SortArrows dir={dir} />
                          </button>
                        ) : c.hideHeader ? (
                          <span className="sr-only">{c.header}</span>
                        ) : (
                          c.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              {shown.map((g) => (
                <tbody key={g.key}>
                  {g.title && (
                    <tr className="adm-group">
                      <th scope="rowgroup" colSpan={columns.length}>
                        {g.title}
                      </th>
                    </tr>
                  )}
                  {g.rows.map((row, i) => (
                    <tr
                      key={rowKey(row)}
                      className="adm-row"
                      style={step(i)}
                      data-muted={muted?.(row) || undefined}
                      data-link={rowHref?.(row) ? true : undefined}
                      onClick={rowHref ? (e) => openRow(e, row) : undefined}
                    >
                      {columns.map((c, j) =>
                        j === 0 ? (
                          <th key={c.key} scope="row" className={cellClass(c)}>
                            {c.cell(row)}
                          </th>
                        ) : (
                          <td key={c.key} className={cellClass(c)}>
                            {c.cell(row)}
                          </td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              ))}
              {foot && <tfoot>{foot}</tfoot>}
            </table>
          </div>

          {cardsBelow !== "none" && (
            <div className={`border-t border-slate-200 ${split.cards}`}>
              {shown.map((g) => (
                <div key={g.key}>
                  {g.title && <div className="adm-group-title">{g.title}</div>}
                  <ul className={cardColumns === 2 ? "grid md:grid-cols-2" : ""}>
                    {g.rows.map((row, i) => (
                      <li
                        key={rowKey(row)}
                        className="adm-item"
                        style={step(i)}
                        data-muted={muted?.(row) || undefined}
                        data-link={rowHref?.(row) ? true : undefined}
                        onClick={rowHref ? (e) => openRow(e, row) : undefined}
                      >
                        {card ? card(row) : <AutoCard columns={columns} row={row} />}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {pageSize && total > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 px-4 py-2.5 text-[13px] text-slate-600 sm:px-5">
          <p role="status">
            {pages > 1 ? `Hiện ${first + 1}–${first + shownCount} trên ${total} ${unit}` : `Hiện ${total} ${unit}`}
          </p>
          {pages > 1 && <Pager page={page} pages={pages} onGo={goTo} />}
        </div>
      )}
    </div>
  );
}

function SortArrows({ dir }: { dir: 1 | -1 | 0 }) {
  return (
    <svg viewBox="0 0 12 16" className="h-3.5 w-2.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2.5 6 6 2.5 9.5 6" opacity={dir === 1 ? 1 : dir === -1 ? 0.25 : 0.55} />
      <path d="M2.5 10 6 13.5 9.5 10" opacity={dir === -1 ? 1 : dir === 1 ? 0.25 : 0.55} />
    </svg>
  );
}

// Thẻ tự ghép cho điện thoại: ô đầu làm tiêu đề, các cột còn lại thành cặp nhãn và giá trị
function AutoCard<T>({ columns, row }: { columns: Column<T>[]; row: T }) {
  const [head, ...rest] = columns;
  return (
    <>
      {head.cell(row)}
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
        {rest.map((c) => (
          <div key={c.key} className={c.hideHeader ? "col-span-2" : "min-w-0"}>
            <dt className={c.hideHeader ? "sr-only" : "text-xs text-slate-500"}>{c.header}</dt>
            <dd className="text-slate-800">{c.cell(row)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function Pager({ page, pages, onGo }: { page: number; pages: number; onGo: (p: number) => void }) {
  // Tối đa 5 số quanh trang đang xem
  const from = Math.max(0, Math.min(page - 2, pages - 5));
  const numbers = Array.from({ length: Math.min(5, pages) }, (_, i) => from + i);
  const base = "grid h-11 min-w-11 place-items-center rounded-lg font-semibold transition disabled:opacity-35 sm:h-9 sm:min-w-9";
  return (
    <nav aria-label="Phân trang" className="ml-auto flex items-center gap-1">
      <button type="button" aria-label="Trang trước" disabled={page === 0} onClick={() => onGo(page - 1)} className={`${base} enabled:hover:bg-slate-100`}>
        <Icon name="chevronLeft" className="h-4 w-4" />
      </button>
      {numbers.map((n) => (
        <button
          key={n}
          type="button"
          aria-label={`Trang ${n + 1}`}
          aria-current={n === page ? "page" : undefined}
          onClick={() => onGo(n)}
          className={`${base} ${n === page ? "bg-brand-700 text-white" : "text-slate-800 hover:bg-slate-100"}`}
        >
          {n + 1}
        </button>
      ))}
      <button type="button" aria-label="Trang sau" disabled={page === pages - 1} onClick={() => onGo(page + 1)} className={`${base} enabled:hover:bg-slate-100`}>
        <Icon name="chevronRight" className="h-4 w-4" />
      </button>
    </nav>
  );
}

// Dải tab lọc trên đầu bảng: gạch chân trượt sang tab đang chọn
export function TableTabs<V extends string>({ label, tabs, value, onChange }: { label: string; tabs: TableTab<V>[]; value: V; onChange: (v: V) => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLSpanElement>(null);
  const signature = tabs.map((t) => `${t.label}${t.count ?? ""}`).join("|");

  useLayoutEffect(() => {
    const box = boxRef.current;
    const ink = inkRef.current;
    if (!box || !ink) return;
    const place = () => {
      const on = box.querySelector<HTMLElement>('[aria-pressed="true"]');
      ink.style.transform = on ? `translateX(${on.offsetLeft + 12}px) scaleX(${Math.max(0, on.offsetWidth - 24)})` : "scaleX(0)";
      // Điện thoại: tab đang chọn nằm ngoài khung nhìn thì kéo vào
      if (on && (on.offsetLeft < box.scrollLeft || on.offsetLeft + on.offsetWidth > box.scrollLeft + box.clientWidth)) box.scrollLeft = on.offsetLeft - 16;
    };
    place();
    const watcher = new ResizeObserver(place);
    watcher.observe(box);
    box.querySelectorAll("button").forEach((b) => watcher.observe(b));
    return () => watcher.disconnect();
  }, [value, signature]);

  return (
    <div ref={boxRef} role="group" aria-label={label} className="adm-tabs">
      {tabs.map((t) => (
        <button key={t.value} type="button" aria-pressed={value === t.value} onClick={() => onChange(t.value)}>
          {t.label}
          {t.count !== undefined && <span className="adm-count">{t.count}</span>}
        </button>
      ))}
      <span ref={inkRef} aria-hidden className="adm-ink" />
    </div>
  );
}

export function TableSearch({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative min-w-[220px] flex-1">
      <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-slate-500" />
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input id={id} type="search" placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${TABLE_FIELD} w-full pl-10`} />
    </div>
  );
}

// Ô chọn trong thanh công cụ của bảng
export const TABLE_FIELD =
  "min-h-11 max-w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-base text-slate-900 outline-none transition placeholder:text-slate-500 hover:border-slate-300 focus:border-brand-500 focus:ring-4 focus:ring-brand-500/20 sm:min-h-10 sm:text-sm";

// Nút trong cột thao tác. "main" đổi xanh khi rê chuột vào dòng
export function rowActionClass(kind: "main" | "plain" = "plain"): string {
  return `adm-action ${kind === "main" ? "adm-action-main" : ""}`;
}
