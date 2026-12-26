import type { ReactNode } from "react";
import { DataTable, PanelTitle, PersonCell, Stars, type Column, type IconName } from "@/components/ui";
import { REASON_LABELS, type ReportBreakdownData } from "@/lib/report";
import { formatShort } from "@/lib/time";

type SaleRow = ReportBreakdownData["sales"][number];
type PropertyRow = ReportBreakdownData["properties"][number];

const TINT = {
  blue: "bg-blue-100 text-blue-700",
  green: "bg-emerald-100 text-emerald-700",
  amber: "bg-amber-100 text-amber-800",
  violet: "bg-violet-100 text-violet-700",
  rose: "bg-rose-100 text-rose-700",
  slate: "bg-slate-100 text-slate-900",
} as const;

// Số đếm: có giá trị thì nằm trong ô màu, bằng 0 thì để nhạt cho dễ lướt
function Count({ value, tint, children }: { value: number; tint: keyof typeof TINT; children?: ReactNode }) {
  return <span className={`inline-grid h-7 min-w-8 place-items-center whitespace-nowrap rounded-lg px-2 ${value ? `font-bold ${TINT[tint]}` : "text-slate-500"}`}>{children ?? value}</span>;
}

const count = <T,>(key: string, header: string, tint: keyof typeof TINT, value: (row: T) => number): Column<T> => ({
  key,
  header,
  align: "center",
  sort: value,
  cell: (row) => <Count value={value(row)} tint={tint} />,
});

const SALE_COLUMNS: Column<SaleRow>[] = [
  { key: "name", header: "Sale", sort: (s) => s.name, className: "whitespace-nowrap", cell: (s) => <PersonCell name={s.name} size="sm" sub={s.role === "MANAGER" ? "Quản lý" : undefined} /> },
  count("assigned", "Được giao", "slate", (s) => s.assignedLeads),
  count("active", "Đang giữ", "blue", (s) => s.activeLeads),
  count("ontime", "Đúng hạn", "green", (s) => s.respondedOnTime),
  count("overdue", "Quá hạn", "rose", (s) => s.overdueUnanswered),
  count("viewed", "Đã đến xem", "violet", (s) => s.viewedLeads),
  count("deposit", "Tạo HĐ cọc", "amber", (s) => s.depositLeads),
  count("signed", "Đã ký", "green", (s) => s.signedLeads),
];

// Chủ đề khách nhắc trong nhận xét về căn này
function Reasons({ reasons }: { reasons: Record<string, number> }) {
  const list = Object.entries(reasons).filter(([, n]) => n > 0);
  if (list.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      {list.map(([key, n]) => (
        <span key={key} className="whitespace-nowrap rounded-full bg-violet-100 px-2 py-px text-xs font-medium text-violet-700">
          {REASON_LABELS[key] ?? key} {n}
        </span>
      ))}
    </span>
  );
}

const PROPERTY_COLUMNS: Column<PropertyRow>[] = [
  {
    key: "name",
    header: "Căn nhà",
    sort: (p) => p.name,
    className: "min-w-40",
    cell: (p) => (
      <>
        <span className="font-semibold text-slate-900" title={`Mã căn #${p.propertyId}`}>
          {p.name}
        </span>
        <Reasons reasons={p.reasons} />
      </>
    ),
  },
  {
    key: "scheduled",
    header: "Buổi / khách",
    align: "center",
    sort: (p) => p.scheduledViewings,
    cell: (p) => (
      <Count value={p.scheduledViewings} tint="blue">
        {p.scheduledViewings} / {p.uniqueVisitors}
      </Count>
    ),
  },
  count("attended", "Đã đến", "violet", (p) => p.attendedCustomers),
  {
    key: "missed",
    header: "Huỷ / không đến",
    align: "center",
    sort: (p) => p.cancelledViewings + p.noShowViewings,
    cell: (p) => (
      <Count value={p.cancelledViewings + p.noShowViewings} tint="rose">
        {p.cancelledViewings} / {p.noShowViewings}
      </Count>
    ),
  },
  {
    key: "rating",
    header: "Đánh giá",
    sort: (p) => p.averageRating,
    className: "whitespace-nowrap",
    cell: (p) =>
      p.averageRating === null ? (
        <span className="text-slate-500">Chưa có</span>
      ) : (
        <>
          <Stars value={p.averageRating} className="h-4 w-4" />
          <span className="block text-xs text-slate-600">
            {p.averageRating.toLocaleString("vi-VN")}/5, {p.feedbackCount} phản hồi
          </span>
        </>
      ),
  },
  count("interested", "Muốn cọc", "amber", (p) => p.interestedCustomers),
  {
    key: "contracts",
    header: "HĐ cọc / đã ký",
    align: "center",
    sort: (p) => p.depositContracts,
    cell: (p) => (
      <Count value={p.depositContracts + p.signedContracts} tint="green">
        {p.depositContracts} / {p.signedContracts}
      </Count>
    ),
  },
];

interface BarRow {
  key: string | number;
  label: string;
  // Mỗi đoạn: giá trị và màu. Bề dài theo max chung của biểu đồ
  parts: { value: number; color: string }[];
  text: string;
}

function BarPanel({ icon, title, note, rows, max, empty }: { icon: IconName; title: string; note?: ReactNode; rows: BarRow[]; max?: number; empty: string }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.parts.reduce((s, p) => s + p.value, 0)));
  return (
    <section aria-label={title} className="adm-panel pg-card">
      <PanelTitle icon={icon} title={title}>
        {note}
      </PanelTitle>
      {rows.length === 0 ? (
        <p className="grid flex-1 place-content-center py-6 text-sm text-slate-600">{empty}</p>
      ) : (
        <ul className="rp-bars">
          {rows.map((r) => (
            <li key={r.key}>
              <span className="truncate text-slate-800" title={r.label}>
                {r.label}
              </span>
              <span className="pg-track rp-track">
                {r.parts.map((p, i) => (
                  <span key={i} className="ld-bar" style={{ width: `${(p.value / top) * 100}%`, background: p.color }} />
                ))}
              </span>
              <b className="whitespace-nowrap text-right text-slate-900">{r.text}</b>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <span className="flex flex-wrap justify-end gap-x-3 text-xs text-slate-600">
      {items.map(([label, color]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <i aria-hidden className="h-2.5 w-2.5 rounded-[3px]" style={{ background: color }} /> {label}
        </span>
      ))}
    </span>
  );
}

// Quy tắc nghiệp vụ: không xếp hạng sale. Biểu đồ giữ thứ tự của bảng và chỉ hiện số đếm, không tính tỉ lệ
export function SalesTab({ data }: { data: ReportBreakdownData }) {
  const active = data.sales.filter((s) => s.assignedLeads + s.activeLeads + s.respondedOnTime + s.overdueUnanswered > 0);
  return (
    <>
      <div className="rp-split">
      <DataTable
        className="ac-table"
        caption="Số khách của từng sale trong kỳ"
        columns={SALE_COLUMNS}
        rows={data.sales}
        rowKey={(s) => s.userId ?? "unknown"}
        cardsBelow="xl"
        cardColumns={2}
        pageSize={8}
        unit="người"
        empty={{ icon: "users", title: "Chưa có nhân viên hoặc hoạt động trong kỳ" }}
      />
      <div className="rp-pair">
        <BarPanel
          icon="clock"
          title="Trả lời khách mới"
          note={
            <Legend
              items={[
                ["Đúng hạn", "#10b981"],
                ["Quá hạn", "#ef4444"],
              ]}
            />
          }
          empty="Chưa có khách nào được giao trong kỳ."
          rows={active
            .filter((s) => s.respondedOnTime + s.overdueUnanswered > 0)
            .map((s) => ({
              key: s.userId ?? "unknown",
              label: s.name,
              parts: [
                { value: s.respondedOnTime, color: "#10b981" },
                { value: s.overdueUnanswered, color: "#ef4444" },
              ],
              text: `${s.respondedOnTime} / ${s.overdueUnanswered}`,
            }))}
        />
        <BarPanel
          icon="briefcase"
          title="Khách đang giữ"
          note={<span className="text-xs text-slate-600">Lúc {formatShort(data.asOf)}</span>}
          empty="Chưa ai đang giữ khách."
          rows={active.filter((s) => s.activeLeads > 0).map((s) => ({ key: s.userId ?? "unknown", label: s.name, parts: [{ value: s.activeLeads, color: "#3b82f6" }], text: String(s.activeLeads) }))}
        />
      </div>
      </div>
      <p className="rp-note">
        Đang giữ và quá hạn chốt lúc lập báo cáo, các số khác thuộc kỳ báo cáo. Đúng hạn chỉ tính lần giao khách hiện tại bắt đầu trong kỳ. Khách chuyển sale có thể xuất hiện ở nhiều dòng.
        {data.dataQuality.unparsedAssignments > 0 && <span className="font-semibold text-amber-700"> Cần kiểm tra: {data.dataQuality.unparsedAssignments} mốc giao khách chưa xác định được người nhận.</span>}
      </p>
    </>
  );
}

const SHOWN = 6;

export function PropertiesTab({ data }: { data: ReportBreakdownData }) {
  const booked = data.properties.filter((p) => p.scheduledViewings > 0).sort((a, b) => b.scheduledViewings - a.scheduledViewings);
  const reasons = Object.keys(REASON_LABELS)
    .map((key) => ({ key, total: data.properties.reduce((sum, p) => sum + (p.reasons[key] ?? 0), 0) }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total);
  return (
    <>
      <div className="rp-split">
      <DataTable
        className="ac-table"
        caption="Lịch xem, đánh giá và hợp đồng theo từng căn nhà"
        columns={PROPERTY_COLUMNS}
        rows={data.properties}
        rowKey={(p) => p.propertyId}
        cardsBelow="xl"
        cardColumns={2}
        pageSize={6}
        unit="căn"
        empty={{ icon: "home", title: "Chưa có căn nhà trong danh mục" }}
      />
      <div className="rp-pair">
        <BarPanel
          icon="eye"
          title="Đặt xem rồi có đến không"
          note={
            <Legend
              items={[
                ["Đã đến", "#10b981"],
                ["Còn lại", "#94a3b8"],
              ]}
            />
          }
          empty="Chưa có buổi xem nào trong kỳ."
          rows={booked.slice(0, SHOWN).map((p) => ({
            key: p.propertyId,
            label: p.name,
            parts: [
              { value: p.attendedViewings, color: "#10b981" },
              { value: p.scheduledViewings - p.attendedViewings, color: "#94a3b8" },
            ],
            text: `${p.attendedViewings}/${p.scheduledViewings} buổi`,
          }))}
        />
        <BarPanel icon="chat" title="Khách nhắc đến điều gì" empty="Chưa có nhận xét nào để phân nhóm." rows={reasons.map((r) => ({ key: r.key, label: REASON_LABELS[r.key], parts: [{ value: r.total, color: "#7c3aed" }], text: `${r.total} lần` }))} />
      </div>
      </div>
      <p className="rp-note">
        Buổi / khách là số buổi hẹn và số khách đặt. Buổi xem tính theo giờ hẹn trong kỳ, cảm nhận theo ngày gửi, hợp đồng theo ngày tạo hoặc ký. “Muốn cọc” là ý định; “HĐ cọc” là hợp đồng đã tạo, chưa có nghĩa đã nhận tiền. Chủ đề khách nhắc đến là phân nhóm từ khoá trong nhận xét của khách chọn xem căn khác hoặc không còn nhu cầu, không phải kết luận nguyên nhân.
        {data.dataQuality.unmappedFeedbacks > 0 && <span className="font-semibold text-amber-700"> Cần kiểm tra: {data.dataQuality.unmappedFeedbacks} phản hồi chưa xác định được căn.</span>}
      </p>
    </>
  );
}
