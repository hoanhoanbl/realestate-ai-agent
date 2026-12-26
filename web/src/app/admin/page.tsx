"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { CountUp, FunnelChart, Gauge, LevelDonut, Sparkline, TrendChart } from "@/components/OverviewCharts";
import PropertyImage from "@/components/PropertyImage";
import { Alert, Icon, Skeleton } from "@/components/ui";
import { getContracts, getFunnel, getLeads, getProperties, getSchedule, getStats, getTasks } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { buildOverview, splitMoney, type Overview, type Todo, type TodoTone } from "@/lib/overview";

const POLL_MS = 15000;
const TODO_SHOWN = 3;
const SLOTS_SHOWN = 4;

const TONE: Record<TodoTone, string> = {
  amber: "bg-amber-100 text-amber-800",
  blue: "bg-blue-100 text-blue-700",
  green: "bg-emerald-100 text-emerald-700",
  red: "bg-red-100 text-red-700",
  slate: "bg-slate-100 text-slate-600",
};

// Thẻ trong lưới. Lớp ngoài lo hiệu ứng vào trang (chạy một lần), lớp trong lo hiệu ứng rê chuột
function Panel({ span, i, className = "", children }: { span: string; i: number; className?: string; children: ReactNode }) {
  return (
    <div className={`adm-enter min-w-0 ${span}`} style={{ "--i": i } as CSSProperties}>
      <section className={`adm-card flex flex-col p-4 sm:p-[18px] ${className}`}>{children}</section>
    </div>
  );
}

function PanelTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 className="font-bold text-slate-900">{children}</h2>
      {note && <span className="text-right text-xs text-slate-500">{note}</span>}
    </div>
  );
}

// Một câu nói việc gấp nhất, để nhìn vào là biết phải làm gì
function headline(o: Overview): { count: string; text: string; action: string; href: string } | null {
  if (o.pending > 0) return { count: `${o.pending} khách`, text: "đang chờ bạn duyệt lịch", action: "Duyệt ngay", href: "/admin/leads?status=NEW" };
  const urgent = o.todos.filter((t) => t.key !== "failed");
  if (urgent.length > 0) return { count: `${urgent.length} việc`, text: "đang chờ bạn xử lý", action: "Xử lý việc đầu tiên", href: urgent[0].href };
  return null;
}

function Hero({ o, name }: { o: Overview; name: string }) {
  const main = headline(o);
  const today =
    o.today.total === 0
      ? "Hôm nay không có buổi xem nhà."
      : o.today.done === o.today.total
        ? `Hôm nay có ${o.today.total} buổi xem nhà, đã xong hết.`
        : `Hôm nay có ${o.today.total} buổi xem nhà, đã xong ${o.today.done}.`;
  return (
    <div className="adm-enter min-w-0 md:col-span-2 xl:col-span-6">
      <section className="adm-card flex min-h-[226px] flex-col overflow-hidden !border-transparent !bg-[#0a1324] p-5 text-white">
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh nền trang trí, lưu sẵn trong public */}
        <img src="/admin-hero.webp" alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-[#0a1324] from-10% via-[#0a1324]/85 via-50% to-[#0a1324]/65 sm:to-[#0a1324]/25" />
        <p className="text-sm text-[#d5deee]">
          {name ? `Xin chào, ${name}` : "Xin chào"} <span className="mx-1 text-[#8c9cbb]">|</span> {o.dateLabel}
        </p>
        <h1 className="mt-2 max-w-[15em] text-balance text-3xl font-bold leading-tight tracking-tight sm:text-[2.1rem]">
          {main ? (
            <>
              <span className="text-[#fbbf24]">{main.count}</span> {main.text}
            </>
          ) : (
            "Mọi việc đã xong, không có gì tồn"
          )}
        </h1>
        <p className="mt-2 text-sm text-[#d5deee]">{today}</p>
        <div className="mt-auto flex flex-wrap gap-2.5 pt-4">
          {main && (
            <Link
              href={main.href}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#fbbf24] px-5 text-sm font-bold text-[#1c1203] outline-none transition duration-300 hover:bg-[#fcd34d] focus-visible:ring-4 focus-visible:ring-white/50 active:scale-[0.98]"
            >
              {main.action} <Icon name="arrowRight" className="h-4 w-4" />
            </Link>
          )}
          <Link
            href="/admin/lich-xem"
            className="inline-flex min-h-11 items-center rounded-xl bg-white/15 px-5 text-sm font-semibold text-white outline-none transition duration-300 hover:bg-white/25 focus-visible:ring-4 focus-visible:ring-white/50 active:scale-[0.98]"
          >
            Xem lịch xem nhà
          </Link>
        </div>
      </section>
    </div>
  );
}

function TodoRow({ todo }: { todo: Todo }) {
  return (
    <li className="border-t border-slate-100 first:border-t-0">
      <Link
        href={todo.href}
        className="group -mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 py-2.5 outline-none transition-colors duration-300 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${TONE[todo.tone]}`}>
          <Icon name={todo.icon} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900">{todo.title}</span>
          <span className="block truncate text-xs text-slate-500" title={todo.detail}>{todo.detail}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 transition-colors duration-300 group-hover:bg-[#1d4ed8] group-hover:text-white">
          {todo.action}
        </span>
      </Link>
    </li>
  );
}

function TodoPanel({ todos }: { todos: Todo[] }) {
  const [open, setOpen] = useState(false);
  const hidden = todos.length - TODO_SHOWN;
  return (
    <Panel span="md:col-span-2 xl:col-span-5" i={6}>
      <PanelTitle note={todos.length > 0 ? `${todos.length} việc` : undefined}>Cần làm ngay</PanelTitle>
      {todos.length === 0 ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-emerald-700"><Icon name="check" /> Không còn việc nào tồn.</p>
      ) : (
        <ul className="mt-2">{(open ? todos : todos.slice(0, TODO_SHOWN)).map((t) => <TodoRow key={t.key} todo={t} />)}</ul>
      )}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="mt-auto min-h-11 self-start rounded-lg pt-1 text-sm font-semibold text-brand-700 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand-500 sm:min-h-0"
        >
          {open ? "Thu gọn" : `Xem thêm ${hidden} việc`}
        </button>
      )}
    </Panel>
  );
}

function WeekPanel({ week }: { week: Overview["week"] }) {
  return (
    <Panel span="md:col-span-2 xl:col-span-4" i={7}>
      <PanelTitle note={<Link href="/admin/lich-xem" className="-my-3 inline-flex min-h-11 items-center font-medium text-brand-700 hover:underline">Xem cả lịch</Link>}>Lịch xem 7 ngày tới</PanelTitle>
      <ol className="mt-3 grid flex-1 grid-cols-4 gap-1.5 sm:grid-cols-7">
        {week.map((d, i) => {
          const shown = d.slots.length > SLOTS_SHOWN ? d.slots.slice(0, SLOTS_SHOWN - 1) : d.slots;
          return (
            <li key={d.key} className={`min-h-[150px] rounded-xl px-0.5 py-2 text-center text-xs ${i === 0 ? "bg-[#1e40af] text-white" : "bg-slate-100 text-slate-600"}`}>
              {i === 0 ? "Nay" : d.weekday}
              <b className={`mb-1.5 block text-lg leading-tight ${i === 0 ? "" : "text-slate-900"}`}>{d.day}</b>
              {shown.map((s) => (
                <Link
                  key={s.id}
                  href={`/admin/leads/${s.leadId}`}
                  title={`${s.name}${s.done ? ", đã xong" : ""}`}
                  className={`mt-1 flex min-h-7 items-center justify-center gap-0.5 rounded-lg font-semibold outline-none ring-inset transition-shadow duration-300 hover:ring-2 hover:ring-brand-500 focus-visible:ring-2 focus-visible:ring-amber-500 ${
                    s.done ? "bg-[#d1fae5] text-[#065f46]" : "bg-white text-slate-900"
                  }`}
                >
                  {s.time}
                  <span className="sr-only"> {s.name}{s.done ? ", đã xong" : ""}</span>
                </Link>
              ))}
              {d.slots.length > shown.length && <span className="mt-1.5 block font-semibold">+{d.slots.length - shown.length} buổi</span>}
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function TopPanel({ top }: { top: Overview["top"] }) {
  const max = Math.max(1, ...top.map((t) => t.count));
  return (
    <Panel span="md:col-span-2 xl:col-span-3" i={8}>
      <PanelTitle>Căn được hẹn xem nhiều</PanelTitle>
      {top.length === 0 && <p className="mt-3 text-sm text-slate-500">Chưa có buổi xem nào.</p>}
      <ul className="mt-3 flex flex-1 flex-col justify-around gap-3">
        {top.map((t, i) => (
          <li key={t.id} className="group flex items-center gap-3">
            <PropertyImage
              property={{ name: t.name, type: t.property?.type ?? "", imageUrl: t.property?.imageUrl ?? null }}
              showType={false}
              className="h-[52px] w-16 shrink-0 rounded-xl"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-slate-900" title={t.name}>{t.name}</span>
              <span className="text-xs text-slate-500">{t.count} lượt hẹn xem</span>
              <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100">
                <span className="adm-grow block h-full origin-left rounded-full bg-amber-500" style={{ width: `${(t.count / max) * 100}%`, "--i": i } as CSSProperties} />
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const GRID = "grid gap-3.5 md:grid-cols-2 xl:grid-cols-12";

export default function OverviewPage() {
  const session = useSession();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    function load() {
      Promise.all([getFunnel(), getStats(), getLeads(), getSchedule(), getContracts(), getTasks(), getProperties()])
        .then(([funnel, stats, leads, schedule, contracts, signals, properties]) => {
          if (cancelled) return;
          setData(buildOverview({ funnel, stats, leads, schedule, contracts, signals, properties }, new Date()));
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

  const money = data ? splitMoney(data.money.total) : null;

  return (
    <div>
      {error && <Alert className="mb-4">{error}</Alert>}

      {!data && !error && (
        <div className={GRID} aria-label="Đang tải trang tổng quan">
          {["xl:col-span-6 h-[236px]", "xl:col-span-3 h-[236px]", "xl:col-span-3 h-[236px]", "xl:col-span-5 h-[290px]", "xl:col-span-4 h-[290px]", "xl:col-span-3 h-[290px]"].map((c, i) => (
            <Skeleton key={i} className={`!rounded-[1.125rem] ${c}`} />
          ))}
        </div>
      )}

      {data && money && (
        <div className={GRID}>
          <Hero o={data} name={session?.user.name.trim() ?? ""} />

          <Panel span="xl:col-span-3" i={1} className="min-h-[200px] overflow-hidden !border-transparent bg-gradient-to-br from-[#2563eb] to-[#1e3a8a] text-white">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-bold">Tiền cọc đã ký</h2>
              <Link href="/admin/hop-dong" className="-my-3 inline-flex min-h-11 items-center text-xs font-medium text-[#dbe6ff] underline-offset-2 hover:text-white hover:underline">
                {data.money.contracts} hợp đồng
              </Link>
            </div>
            <p className="mt-2 text-[2.6rem] font-bold leading-none tracking-tight">
              <CountUp value={money.value} decimals={money.decimals} /> <span className="text-lg font-semibold tracking-normal">{money.unit}</span>
            </p>
            <Sparkline values={data.money.trend} />
          </Panel>

          <Panel span="xl:col-span-3" i={2}>
            <PanelTitle note="đã ký / tổng khách">Tỉ lệ chốt</PanelTitle>
            <Gauge percent={data.conversion.rate} />
            <p className="mt-1 text-center text-sm text-slate-600">
              {data.conversion.signed} trên {data.total} khách đã ký hợp đồng cọc
            </p>
          </Panel>

          <Panel span="md:col-span-2 xl:col-span-5" i={3} className="min-h-[276px]">
            <PanelTitle note="14 ngày qua">Khách mới và buổi xem</PanelTitle>
            <TrendChart data={data.trend} />
          </Panel>

          <Panel span="xl:col-span-4" i={4}>
            <PanelTitle note="% so với bước trước">Phễu bán hàng</PanelTitle>
            <FunnelChart steps={data.steps} />
            <p className="mt-2 text-xs text-slate-500">
              {data.lost} khách không mua, {data.noShow} khách từng không đến buổi xem
            </p>
          </Panel>

          <Panel span="xl:col-span-3" i={5}>
            <PanelTitle>AI chấm mức tiềm năng</PanelTitle>
            <LevelDonut levels={data.levels} />
          </Panel>

          <TodoPanel todos={data.todos} />
          <WeekPanel week={data.week} />
          <TopPanel top={data.top} />
        </div>
      )}
    </div>
  );
}
