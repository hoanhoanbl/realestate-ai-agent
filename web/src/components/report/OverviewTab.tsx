import type { CSSProperties } from "react";
import CompareBars, { CompareLegend, Delta } from "@/components/CompareBars";
import { PanelTitle, StatTile } from "@/components/ui";
import { formatVnd, sourceLabel, type ReportDetail } from "@/lib/api";
import { splitMoney } from "@/lib/overview";
import { analysisOf, METRIC_ROWS, metricsOf, num, type CareMetricsData, type ReportMetrics } from "@/lib/report";

const SOURCE_COLORS = ["#2563eb", "#0891b2", "#7c3aed", "#d97706", "#059669", "#64748b"];

function moneyText(value: number): string {
  const m = splitMoney(value);
  return `${m.value.toLocaleString("vi-VN", { maximumFractionDigits: m.decimals })} ${m.unit}`;
}

// Tổng quan của một tuần
export default function OverviewTab({ detail }: { detail: ReportDetail }) {
  const m = metricsOf(detail);
  const { insights, recommendations } = analysisOf(detail);
  const delta = (key: string) => num(m.cur[key]) - num(m.prev[key]);
  const rows = METRIC_ROWS.filter((r) => !r.optional || m.cur[r.key] != null);
  const signedAmount = num(m.cur.signed_amount);
  const refund = num(m.cur.refund_amount);
  return (
    <>
      <div className="pg-tiles rp-tiles">
        <StatTile icon="userPlus" tone="blue" value={num(m.cur.new_leads)} label="Khách mới" extra={<Delta value={delta("new_leads")} />} />
        <StatTile icon="home" tone="violet" value={num(m.cur.viewed)} label="Đã xem nhà" extra={<Delta value={delta("viewed")} />} />
        <StatTile icon="contract" tone="green" value={num(m.cur.signed)} label="Hợp đồng đã ký" extra={<Delta value={delta("signed")} />} />
        <StatTile
          icon="cash"
          tone="amber"
          value={moneyText(num(m.cur.confirmed_deposit_amount))}
          label={`Cọc đã thu, đã ký ${moneyText(signedAmount)}`}
          title={`Tiền cọc thực thu: ${formatVnd(num(m.cur.confirmed_deposit_amount))}. Theo hợp đồng đã ký: ${formatVnd(signedAmount)}`}
        />
        <StatTile icon="userX" tone="rose" value={num(m.cur.lost)} label="Không mua" extra={<Delta value={delta("lost")} bad />} />
      </div>
      <div className="rp-grid">
        <section aria-label="So với tuần trước" className="adm-panel pg-card">
          <PanelTitle icon="chart" title="So với tuần trước">
            <CompareLegend />
          </PanelTitle>
          <CompareBars rows={rows.map((r) => ({ label: r.label, current: num(m.cur[r.key]), previous: num(m.prev[r.key]), bad: r.bad }))} />
          {refund > 0 && <p className="mt-3 text-sm text-slate-700">Đã hoàn cho khách của hợp đồng huỷ: <b className="text-slate-900">{formatVnd(refund)}</b></p>}
        </section>
        <div className="rp-col">
          <section aria-label="Phễu chuyển đổi" className="adm-panel pg-card flex-1">
            <PanelTitle icon="filter" title={m.cohort ? "Phễu chuyển đổi 7 ngày" : "Phễu chuyển đổi"} />
            {m.cohort?.period && <p className="-mt-1 mb-2 text-xs text-slate-600">Khách mới của tuần trước ({m.cohort.period}), vì khách tuần này chưa đủ 7 ngày theo dõi.</p>}
            <Funnel m={m} />
          </section>
          <Sources sources={m.sources} />
          {m.breakdowns?.careMetrics && <CareMetricsCard data={m.breakdowns.careMetrics} />}
        </div>
        <div className="rp-col">
          <Notes icon="bulb" title="AI nhận định" items={insights} grow />
          <Notes icon="checkCircle" title="Nên làm tuần tới" items={recommendations} numbered grow />
        </div>
      </div>
    </>
  );
}

// Tỉ lệ tính trên nhóm khách mới của tuần trước, theo dõi 7 ngày. Chưa đủ 7 ngày thì không hiện tỉ lệ sớm
function Funnel({ m }: { m: ReportMetrics }) {
  const c = m.cohort;
  if (!c) {
    const legacy: [string, string][] = [
      ["leadToConfirmed", "Khách mới tới chốt lịch"],
      ["confirmedToViewed", "Chốt lịch tới đã xem"],
      ["viewedToDeposit", "Đã xem tới đặt cọc"],
      ["depositToSigned", "Đặt cọc tới ký"],
    ];
    return (
      <ul className="flex flex-1 flex-col justify-evenly gap-3">
        {legacy.map(([key, label]) => {
          const v = m.funnel?.[key];
          return (
            <li key={key}>
              <p className="flex justify-between text-sm text-slate-700">
                {label} <b className="text-slate-900">{v == null ? "Chưa có" : `${v}%`}</b>
              </p>
              <span className="pg-track mt-1.5">
                <span className="ld-bar bg-[#2563eb]" style={{ width: `${Math.min(100, v ?? 0)}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
    );
  }
  if (c.status !== "READY") {
    return (
      <div className="grid flex-1 place-content-center gap-2 rounded-2xl bg-slate-50 p-6 text-center">
        <p className="text-3xl font-bold text-slate-900">{c.cohortSize}</p>
        <p className="font-semibold text-slate-900">{c.status === "NO_DATA" ? "Chưa có khách mới trong kỳ" : "khách mới đang được theo dõi"}</p>
        <p className="mx-auto max-w-xs text-sm text-slate-600">
          {c.status === "NO_DATA" ? "Có khách mới thì phễu mới tính được." : `${c.matureLeads}/${c.cohortSize} khách đã đủ 7 ngày. Đủ hết thì phễu mới hiện, để tỉ lệ không bị thấp giả.`}
        </p>
      </div>
    );
  }
  const steps: { label: string; count: number; rate: number | null; color: string }[] = [
    { label: "Khách mới", count: c.cohortSize, rate: 100, color: "#1e40af" },
    { label: "Duyệt lịch", ...c.approved, color: "#1d4ed8" },
    { label: "Đã xem nhà", ...c.viewed, color: "#2563eb" },
    { label: "Lập hợp đồng", ...c.contractCreated, color: "#0e7490" },
    { label: "Ký hợp đồng", ...c.signed, color: "#047857" },
    { label: "Thu cọc", ...c.depositConfirmed, color: "#065f46" },
  ];
  return (
    <ol className="rp-funnel" aria-label={c.statusLabel}>
      {steps.map((s, i) => (
        <li key={s.label} className="adm-grow" style={{ "--i": i, width: `${Math.max(s.rate ?? 0, 46)}%`, background: s.color } as CSSProperties}>
          {s.label} <b>{s.count}</b> <span>{s.rate == null ? "" : `${s.rate.toLocaleString("vi-VN")}%`}</span>
        </li>
      ))}
    </ol>
  );
}

function Notes({ icon, title, items, numbered = false, grow = false }: { icon: "bulb" | "checkCircle"; title: string; items: string[]; numbered?: boolean; grow?: boolean }) {
  return (
    <section aria-label={title} className={`adm-panel pg-card ${grow ? "flex-1" : ""}`}>
      <PanelTitle icon={icon} title={title} />
      <ul className={`flex flex-col gap-2.5 text-sm text-slate-800 ${grow ? "flex-1 justify-evenly" : ""}`}>
        {items.map((t, i) => (
          <li key={i} className="flex gap-2.5">
            <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg text-xs font-bold ${numbered ? "bg-blue-100 text-blue-700" : "bg-violet-100 text-violet-700"}`}>
              {numbered ? i + 1 : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{t}</span>
          </li>
        ))}
        {items.length === 0 && <li className="text-slate-600">Chưa có nội dung.</li>}
      </ul>
    </section>
  );
}

const LOST_LABELS: Record<string, string> = {
  PRICE_TOO_HIGH: "Giá cao",
  CHOSE_OTHER_PROPERTY: "Chọn căn khác",
  BOUGHT_ELSEWHERE: "Mua nơi khác",
  UNREACHABLE: "Không liên hệ được",
  NO_LONGER_NEEDED: "Không còn nhu cầu",
  OTHER: "Khác",
  STALE: "Im lặng 14 ngày (STALE)",
  NO_SHOW: "Không đến xem",
  EXPIRED: "Quá hạn xử lý",
  CUSTOMER_CANCELLED: "Khách huỷ",
  NOT_INTERESTED: "Không quan tâm (cũ)",
  UNKNOWN: "Không xác định",
};

function CareMetricsCard({ data }: { data: CareMetricsData }) {
  const lostRows = Object.entries(data.lostByReason ?? {}).sort((a, b) => b[1] - a[1]);
  const totalLost = lostRows.reduce((sum, [, count]) => sum + count, 0);
  return (
    <section aria-label="Hiệu quả chăm sóc" className="adm-panel pg-card">
      <PanelTitle icon="checkCircle" title="Hiệu quả chăm sóc" />
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-slate-50 p-2.5">
          <p className="text-lg font-bold text-slate-900">
            {data.meanContactMinutes == null ? "—" : `${data.meanContactMinutes.toLocaleString("vi-VN")}p`}
          </p>
          <p className="text-[11px] text-slate-600">TB liên hệ</p>
        </div>
        <div className="rounded-xl bg-amber-50 p-2.5">
          <p className="text-lg font-bold text-amber-800">{data.unreachedAfterDay7}</p>
          <p className="text-[11px] text-amber-800">Chưa liên hệ được sau 7 ngày</p>
        </div>
        <div className="rounded-xl bg-rose-50 p-2.5">
          <p className="text-lg font-bold text-rose-800">{data.staleClosedLeads}</p>
          <p className="text-[11px] text-rose-800">Tự đóng do im lặng 14 ngày</p>
        </div>
      </div>
      <p className="mt-2.5 text-xs text-slate-600">
        {data.contactedSessions}/{data.assignmentSessions} phiên đã liên hệ, {data.unreachedSessions} chưa liên hệ
        {data.unknownSessions > 0 ? `, ${data.unknownSessions} chưa rõ người giao` : ""}.
      </p>
      {lostRows.length > 0 && (
        <ul className="mt-3 grid gap-2">
          {lostRows.map(([reason, count]) => {
            const pct = totalLost > 0 ? Math.round((count / totalLost) * 100) : 0;
            return (
              <li key={reason} className="text-[13px]">
                <p className="flex justify-between gap-2 text-slate-700">
                  <span className="truncate">{LOST_LABELS[reason] ?? reason}</span>
                  <b className="text-slate-900">{count} khách ({pct}%)</b>
                </p>
                <span className="pg-track mt-1">
                  <span className="ld-bar bg-rose-500" style={{ width: `${pct}%` }} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Sources({ sources }: { sources: ReportMetrics["sources"] }) {
  const rows = Object.entries(sources ?? {});
  return (
    <section aria-label="Nguồn khách" className="adm-panel pg-card">
      <PanelTitle icon="globe" title="Nguồn khách" />
      {rows.length === 0 ? (
        <p className="text-sm text-slate-600">Chưa có dữ liệu nguồn khách trong kỳ.</p>
      ) : (
        <ul className="grid gap-2.5">
          {rows.map(([key, v], i) => (
            <li key={key} className="text-[13px]">
              <p className="flex items-center gap-2 text-slate-700">
                <span className="min-w-0 flex-1 truncate">{sourceLabel(key)}</span>
                <b className="text-slate-900">
                  {v.current} khách, {(v.rate ?? 0).toLocaleString("vi-VN")}%
                </b>
                <Delta value={v.delta} />
              </p>
              <span className="pg-track mt-1">
                <span className="ld-bar" style={{ width: `${Math.min(100, v.rate ?? 0)}%`, background: SOURCE_COLORS[i % SOURCE_COLORS.length] }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
