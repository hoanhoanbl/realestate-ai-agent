"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { PropertiesTab, SalesTab } from "@/components/report/BreakdownTabs";
import OverviewTab from "@/components/report/OverviewTab";
import ReportHero, { type ReportTab } from "@/components/report/ReportHero";
import { Alert, Button, Icon, Skeleton, type IconName } from "@/components/ui";
import { getReport, getReports, runReportNow, type ReportDetail, type ReportRow } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { metricsOf } from "@/lib/report";

// useSearchParams cần nằm trong Suspense
export default function ReportsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
      <ReportsContent />
    </Suspense>
  );
}

const PREVIEW: { icon: IconName; label: string }[] = [
  { icon: "chart", label: "So với tuần trước" },
  { icon: "filter", label: "Phễu chuyển đổi" },
  { icon: "team", label: "Kết quả từng sale" },
  { icon: "home", label: "Hiệu quả từng căn nhà" },
];

function ReportsContent() {
  const session = useSession();
  const searchParams = useSearchParams();
  const wantedId = Number(searchParams.get("id")) || null;

  const [list, setList] = useState<ReportRow[] | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(wantedId);
  const [detail, setDetail] = useState<ReportDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [tab, setTab] = useState<ReportTab>("OVERVIEW");

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    getReports()
      .then((rows) => {
        if (cancelled) return;
        setList(rows);
        setError(null);
        // mặc định mở báo cáo mới nhất
        setSelectedId((cur) => cur ?? rows[0]?.id ?? null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Lỗi không xác định.");
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  useEffect(() => {
    if (selectedId === null) return;
    let cancelled = false;
    getReport(selectedId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Lỗi không xác định.");
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  if (session && session.user.role !== "MANAGER") {
    return (
      <Alert tone="warning">Chỉ quản lý được xem báo cáo kinh doanh.</Alert>
    );
  }

  // Bỏ số liệu và lỗi của tuần trước đó, để không đọc nhầm số tuần cũ dưới tên tuần mới
  function select(id: number) {
    if (id === selectedId) return;
    setDetail(null);
    setError(null);
    setSelectedId(id);
  }

  async function runNow() {
    setRunning(true);
    setNotice(null);
    setError(null);
    try {
      await runReportNow();
      setNotice("Đã nhờ n8n tạo báo cáo. AI cần khoảng 30 đến 60 giây, trang sẽ tự cập nhật.");
      // thăm dò vài lần cho tới khi báo cáo mới xuất hiện
      const before = list?.[0]?.id ?? 0;
      let created = false;
      for (let i = 0; i < 12 && !created; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const rows = await getReports();
        if ((rows[0]?.id ?? 0) > before) {
          created = true;
          setList(rows);
          select(rows[0].id);
        }
      }
      setNotice(created ? null : "Chưa thấy báo cáo mới sau 1 phút. AI có thể đang chậm: tải lại trang sau vài phút, nếu vẫn chưa có thì kiểm tra luồng 4 trong n8n.");
    } catch (e: unknown) {
      setNotice(null);
      setError(e instanceof Error ? e.message : "Không tạo được báo cáo.");
    } finally {
      setRunning(false);
      reload();
    }
  }

  const breakdowns = detail ? metricsOf(detail).breakdowns : undefined;
  return (
    <section className="pg-root">
      <div className="pg pg-min">
        {list !== null && list.length === 0 && selectedId === null && <h1 className="sr-only">Báo cáo kinh doanh</h1>}
        {selectedId !== null && list !== null && (
          <ReportHero list={list} selectedId={selectedId} detail={detail} tab={tab} running={running} onSelect={select} onTab={setTab} onRun={() => void runNow()} />
        )}
        {notice && <Alert tone="info">{notice}</Alert>}
        {error && <Alert>{error}</Alert>}
        {list === null && !error && <Skeleton className="h-96 rounded-[1.125rem]" />}

        {list !== null && list.length === 0 && selectedId === null && (
          <div className="adm-panel rp-empty">
            <span className="grid h-[74px] w-[74px] place-items-center rounded-3xl bg-blue-100 text-blue-700">
              <Icon name="chart" className="h-9 w-9" />
            </span>
            <h2 className="text-xl font-bold text-slate-900">Chưa có báo cáo nào</h2>
            <p className="max-w-lg text-slate-600">Báo cáo tự tạo lúc 8 giờ sáng thứ Hai hằng tuần. Muốn xem ngay thì bấm nút bên dưới, AI cần khoảng 30 đến 60 giây.</p>
            <Button onClick={() => void runNow()} disabled={running}>
              <Icon name="sparkles" className="h-4 w-4" />
              {running ? "Đang tạo…" : "Tạo báo cáo ngay"}
            </Button>
            <ul className="rp-preview">
              {PREVIEW.map((p) => (
                <li key={p.label}>
                  <Icon name={p.icon} className="h-6 w-6 text-brand-700" />
                  {p.label}
                </li>
              ))}
            </ul>
          </div>
        )}

        {selectedId !== null && list !== null && !detail && !error && <Skeleton className="h-80 rounded-[1.125rem]" />}
        {detail && (
          <div key={`${detail.id}:${tab}`} className="rp-body">
            {tab === "OVERVIEW" ? (
              <OverviewTab detail={detail} />
            ) : breakdowns?.version === 1 ? (
              tab === "SALES" ? (
                <SalesTab data={breakdowns} />
              ) : (
                <PropertiesTab data={breakdowns} />
              )
            ) : (
              <div className="adm-panel rp-empty">
                <Icon name="chart" className="h-9 w-9 text-slate-500" />
                <p className="max-w-lg text-slate-600">Báo cáo này được tạo trước khi có thống kê theo sale và theo căn nhà. Tạo báo cáo mới để xem.</p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
