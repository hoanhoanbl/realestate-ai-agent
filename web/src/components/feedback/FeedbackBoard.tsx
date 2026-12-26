"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ActionCard from "@/components/ActionCard";
import AlertReview from "@/components/feedback/AlertReview";
import WorkModal, { OUTCOME_ICONS, workClosed } from "@/components/feedback/WorkModal";
import PropertyImage from "@/components/PropertyImage";
import { Alert, Avatar, Badge, Icon, PanelTitle, Skeleton, Stars, StatTile, TableSearch, type BadgeTone, type IconName, type StatTone } from "@/components/ui";
import { FEEDBACK_WORK_OUTCOMES, getFeedbackWork, getLead, getProperty, type FeedbackWork, type Property } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { normalizeText } from "@/lib/property";
import { dayLabel, formatShort, formatTime, vnDayKey } from "@/lib/time";

type Group = "LATE" | "TODAY" | "NEXT" | "DONE";
const GROUPS: { value: Group; label: string; icon: IconName; tone: StatTone; text: string }[] = [
  { value: "LATE", label: "Quá hạn", icon: "alert", tone: "rose", text: "text-rose-700" },
  { value: "TODAY", label: "Hôm nay", icon: "clock", tone: "amber", text: "text-amber-800" },
  { value: "NEXT", label: "Sắp tới", icon: "calendar", tone: "blue", text: "text-slate-600" },
  { value: "DONE", label: "Đã xong", icon: "checkCircle", tone: "green", text: "text-slate-600" },
];

const INTEREST: Record<string, { label: string; short: string; tone: BadgeTone; color: string }> = {
  DEPOSIT: { label: "Muốn đặt cọc", short: "Muốn cọc", tone: "green", color: "#10b981" },
  OTHER: { label: "Muốn xem căn khác", short: "Xem căn khác", tone: "sky", color: "#3b82f6" },
  NONE: { label: "Không quan tâm", short: "Không quan tâm", tone: "neutral", color: "#94a3b8" },
};

const OUTCOMES = ["CONTACTED", "NEXT_VIEWING", "NEEDS_TIME", "UNREACHABLE", "NOT_BUYING"];
const LIMIT = 200;

function groupOf(work: FeedbackWork, now: number): Group {
  if (workClosed(work)) return "DONE";
  if (work.overdue || new Date(work.dueAt).getTime() <= now) return "LATE";
  return vnDayKey(work.dueAt) === vnDayKey(new Date(now)) ? "TODAY" : "NEXT";
}

function dueText(work: FeedbackWork, group: Group, now: number): string {
  if (group === "DONE") return work.completedAt ? `Xong ${formatShort(work.completedAt)}` : "Đã đóng hồ sơ";
  if (group === "TODAY") return `Trước ${formatTime(work.dueAt)}`;
  if (group === "NEXT") return formatShort(work.dueAt);
  const minutes = Math.max(1, Math.floor((now - new Date(work.dueAt).getTime()) / 60000));
  if (minutes < 60) return `Trễ ${minutes} phút`;
  return minutes < 1440 ? `Trễ ${Math.floor(minutes / 60)} giờ` : `Trễ ${Math.floor(minutes / 1440)} ngày`;
}

// Trang Theo dõi phản hồi: danh sách việc bên trái, khách đang chọn ở giữa, ghi kết quả bên phải
export default function FeedbackBoard() {
  const session = useSession();
  const [data, setData] = useState<{ rows: FeedbackWork[]; now: number; capped: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState<Group | null>(null);
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<number | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const userId = session?.user.id;

  useEffect(() => {
    if (userId === undefined) return;
    let active = true;
    // Tải riêng việc còn mở và việc đã xong: mỗi lần API trả tối đa 200 dòng, gộp chung thì việc cũ đẩy mất việc đang mở
    const load = () =>
      Promise.all([getFeedbackWork("OPEN"), getFeedbackWork("COMPLETED")])
        .then(([open, done]) => {
          if (!active) return;
          setData({ rows: [...open, ...done.reverse()], now: Date.now(), capped: open.length >= LIMIT || done.length >= LIMIT });
          setError(null);
        })
        .catch((e: unknown) => {
          if (active) setError(e instanceof Error ? e.message : "Không tải được việc theo dõi.");
        });
    void load();
    const timer = window.setInterval(load, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [userId, revision]);

  const now = data?.now ?? 0;
  const groups = useMemo(() => {
    const map: Record<Group, FeedbackWork[]> = { LATE: [], TODAY: [], NEXT: [], DONE: [] };
    for (const w of data?.rows ?? []) map[groupOf(w, now)].push(w);
    return map;
  }, [data, now]);
  const visible = useMemo(() => {
    const q = normalizeText(query);
    return GROUPS.filter((g) => filter === null || g.value === filter)
      .map((g) => ({ ...g, rows: groups[g.value].filter((w) => !q || normalizeText(`${w.leadName} ${w.propertyName ?? ""} ${w.assignedUserName ?? ""}`).includes(q)) }))
      .filter((g) => g.rows.length > 0);
  }, [groups, filter, query]);
  const rows = visible.flatMap((g) => g.rows);
  const current = rows.find((w) => w.id === pickedId) ?? rows[0];

  const pick = useCallback((id: number) => {
    setPickedId(id);
    // Màn hình hẹp: chi tiết nằm dưới danh sách nên kéo tới cho thấy
    if (window.matchMedia("(max-width: 1023px)").matches) window.setTimeout(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }, []);

  return (
    <section className="pg-root">
      <div className="pg pg-fit">
        <h1 className="sr-only">Theo dõi phản hồi sau buổi xem</h1>
        <div className="pg-tiles">
          {GROUPS.map((g) => (
            <StatTile key={g.value} icon={g.icon} tone={g.tone} value={data ? groups[g.value].length : "–"} label={g.label} pressed={filter === g.value} onClick={() => setFilter(filter === g.value ? null : g.value)} />
          ))}
        </div>
        {session?.user.role === "MANAGER" && <AlertReview />}
        {error && <Alert>{error}</Alert>}
        {!data && !error && (
          <div role="status" aria-label="Đang tải việc theo dõi" className="fb-grid">
            <Skeleton className="min-h-60 rounded-[1.125rem]" />
            <Skeleton className="min-h-60 rounded-[1.125rem]" />
            <Skeleton className="min-h-60 rounded-[1.125rem]" />
          </div>
        )}
        {data && (
          <div className="fb-grid">
            <section aria-label="Danh sách việc" className="adm-panel fb-list">
              <div className="p-3">
                <TableSearch id="feedback-search" label="Tìm khách, căn nhà, sale" value={query} onChange={setQuery} />
              </div>
              <div className="fb-scroll">
                {visible.map((g) => (
                  <div key={g.value}>
                    <h2 className="fb-group">
                      {g.label} · {g.rows.length}
                    </h2>
                    {g.rows.map((w) => (
                      <button key={w.id} type="button" className="fb-item" aria-pressed={w.id === current?.id} onClick={() => pick(w.id)}>
                        <Avatar name={w.leadName} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <b className="min-w-0 flex-1 truncate font-semibold text-slate-900">{w.leadName}</b>
                            <span className={`shrink-0 text-xs font-semibold ${g.text}`}>{dueText(w, g.value, now)}</span>
                          </span>
                          <Stars value={w.rating} className="h-3.5 w-3.5" />
                          <span className="block truncate text-[13px] text-slate-600">{w.comment || "Khách không ghi nhận xét"}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
                {rows.length === 0 && (
                  <p className="px-6 py-10 text-center text-sm text-slate-600">
                    {data.rows.length === 0 ? "Chưa có việc nào. Khách gửi cảm nhận sau buổi xem thì việc tự hiện ở đây." : "Không có việc nào khớp."}
                  </p>
                )}
                {data.capped && <p className="border-t border-slate-200 px-4 py-3 text-xs text-slate-600">Mỗi nhóm hiện tối đa {LIMIT} việc. Mở hồ sơ khách để xem việc cũ hơn.</p>}
              </div>
            </section>
            {current ? (
              <>
                <div ref={detailRef} className="flex min-h-0 min-w-0 scroll-mt-20">
                  <Detail key={current.id} work={current} />
                </div>
                <Side work={current} group={groupOf(current, now)} now={now} rows={data.rows} onSaved={() => setRevision((v) => v + 1)} />
              </>
            ) : (
              <div className="adm-panel fb-none">
                <Icon name="chat" className="h-9 w-9 text-slate-500" />
                <p className="font-semibold text-slate-900">Chọn một việc để xem chi tiết</p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// Số điện thoại lấy từ hồ sơ khách, ảnh lấy từ căn của đúng buổi xem (API việc theo dõi không trả hai thứ này)
function useLeadExtra(work: FeedbackWork) {
  const [extra, setExtra] = useState<{ phone: string | null; property: Property | null }>({ phone: null, property: null });
  const { leadId, viewingId } = work;
  useEffect(() => {
    let active = true;
    getLead(leadId)
      .then(async (lead) => {
        if (!active) return;
        setExtra({ phone: lead.phone, property: null });
        const propertyId = lead.viewings.find((v) => v.id === viewingId)?.propertyId;
        if (!propertyId) return;
        const property = lead.property?.id === propertyId ? lead.property : await getProperty(propertyId);
        if (active) setExtra({ phone: lead.phone, property });
      })
      // Thiếu số hoặc ảnh thì trang vẫn dùng được, nút Hồ sơ dẫn tới đầy đủ thông tin
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [leadId, viewingId]);
  return extra;
}

function Detail({ work }: { work: FeedbackWork }) {
  const { phone, property } = useLeadExtra(work);
  const interest = INTEREST[work.interest];
  return (
    <section aria-label={`Phản hồi của ${work.leadName}`} className="adm-panel fb-detail">
      <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
        <Avatar name={work.leadName} />
        <div className="min-w-0 flex-1 basis-40">
          <h2 className="text-lg font-bold leading-tight text-slate-900 [overflow-wrap:anywhere]">{work.leadName}</h2>
          <p className="text-[13px] text-slate-600">{work.assignedUserName ? `${work.assignedUserName} phụ trách` : "Chưa có người phụ trách"}</p>
        </div>
        {phone && (
          <a href={`tel:${phone}`} className="fb-btn fb-call">
            <Icon name="phone" className="h-[18px] w-[18px]" /> {phone}
          </a>
        )}
        <Link href={`/admin/leads/${work.leadId}`} className="fb-btn">
          <Icon name="user" className="h-[18px] w-[18px]" /> Hồ sơ
        </Link>
      </header>
      <div className="fb-body">
        <div className="flex flex-wrap items-center gap-3">
          <Stars value={work.rating} className="h-7 w-7" />
          <Badge tone={interest?.tone} className="!text-[13px] !font-semibold">
            {interest?.label ?? work.interest}
          </Badge>
          <span className="ml-auto text-[13px] text-slate-600">Gửi lúc {formatShort(work.submittedAt)}</span>
        </div>
        <p className={`whitespace-pre-wrap text-xl font-medium leading-relaxed [overflow-wrap:anywhere] ${work.comment ? "text-slate-900" : "text-slate-500"}`}>{work.comment ? `“${work.comment}”` : "Khách không ghi thêm nhận xét."}</p>
        {work.aiSummary && (
          <div className="flex gap-3 rounded-2xl bg-violet-100 px-4 py-3 text-sm text-violet-900">
            <Icon name="sparkles" className="h-5 w-5 shrink-0" />
            <p className="min-w-0 [overflow-wrap:anywhere]">
              <b className="block font-semibold">AI tóm tắt</b>
              {work.aiSummary}
            </p>
          </div>
        )}
        <div className="fb-photo ld-pic">
          {property ? <div className="absolute inset-0"><PropertyImage property={property} showType={false} className="h-full" /></div> : <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-[#1e3a8a] to-[#0a1324]" />}
          <p className="ld-caption text-white">
            <b className="block text-lg font-bold leading-snug">{work.propertyName ?? "Chưa xác định được căn khách đã xem"}</b>
            {work.viewingTime && (
              <span className="text-[13px]">
                Khách xem lúc {formatTime(work.viewingTime)}, {dayLabel(work.viewingTime).toLowerCase()}
              </span>
            )}
          </p>
        </div>
      </div>
    </section>
  );
}

function Side({ work, group, now, rows, onSaved }: { work: FeedbackWork; group: Group; now: number; rows: FeedbackWork[]; onSaved: () => void }) {
  // Giữ việc lúc mở popup: danh sách tự tải lại mỗi 15 giây không được đổi form đang nhập
  const [editing, setEditing] = useState<{ work: FeedbackWork; outcome: string } | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="fb-side">
      {group === "DONE" ? (
        <ActionCard tone="done" kicker={dueText(work, group, now)} icon="checkCircle" title="Không cần gọi thêm" hint="Kết quả đã lưu vào hồ sơ khách." />
      ) : (
        <ActionCard kicker={group === "NEXT" ? `Hạn ${formatShort(work.dueAt)}` : `${dueText(work, group, now)}, hạn ${formatShort(work.dueAt)}`} icon="clock" title="Gọi xong thì ghi kết quả">
          <div className="fb-outcomes">
            {OUTCOMES.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => {
                  setEditing({ work, outcome: o });
                  setOpen(true);
                }}
              >
                <Icon name={OUTCOME_ICONS[o]} className="h-[18px] w-[18px] shrink-0" />
                {FEEDBACK_WORK_OUTCOMES[o]}
              </button>
            ))}
          </div>
        </ActionCard>
      )}
      {editing && <WorkModal work={editing.work} initial={editing.outcome} open={open} onClose={() => setOpen(false)} onSaved={onSaved} />}
      <History work={work} />
      <Ratings rows={rows} />
    </div>
  );
}

function History({ work }: { work: FeedbackWork }) {
  return (
    <section aria-label="Lịch sử xử lý" className="adm-panel fb-history">
      <div className="px-4 pb-1 pt-3.5">
        <PanelTitle icon="history" title="Lịch sử xử lý" />
      </div>
      <ol className="ld-timeline fb-events">
        {work.history.map((h) => (
          <li key={h.id}>
            <i className={h.outcome === "NOT_BUYING" ? "bg-rose-100 text-rose-700" : h.outcome === "UNREACHABLE" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"}>
              <Icon name={OUTCOME_ICONS[h.outcome] ?? "check"} className="h-4 w-4" />
            </i>
            <div className="min-w-0 text-[13px] text-slate-600 [overflow-wrap:anywhere]">
              <p className="text-sm font-semibold text-slate-900">{FEEDBACK_WORK_OUTCOMES[h.outcome] ?? h.outcome}</p>
              <p className="whitespace-pre-wrap">{h.note}</p>
              <p className="text-xs text-slate-500">
                {h.actorName} · {formatShort(h.createdAt)}
              </p>
              {h.nextDueAt && <p className="text-xs font-medium text-slate-700">Gọi tiếp {formatShort(h.nextDueAt)}</p>}
              {h.nextViewingId && <p className="text-xs font-medium text-slate-700">Đã tạo buổi xem #{h.nextViewingId}</p>}
            </div>
          </li>
        ))}
        <li>
          <i className="bg-amber-100 text-amber-800">
            <Icon name="star" className="h-4 w-4" />
          </i>
          <div className="min-w-0 text-[13px] text-slate-600">
            <p className="text-sm font-semibold text-slate-900">Khách gửi cảm nhận</p>
            <p>
              {work.rating}/5 sao · {formatShort(work.submittedAt)}
            </p>
          </div>
        </li>
      </ol>
    </section>
  );
}

function Ratings({ rows }: { rows: FeedbackWork[] }) {
  const average = rows.reduce((sum, w) => sum + w.rating, 0) / rows.length;
  const mix = Object.entries(INTEREST).map(([key, v]) => ({ ...v, key, count: rows.filter((w) => w.interest === key).length }));
  return (
    <section aria-label="Khách đánh giá" className="adm-panel fb-ratings">
      <PanelTitle icon="star" title="Khách đánh giá">
        <span className="text-[13px] text-slate-600">
          <b className="text-lg font-bold text-slate-900">{average.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}</b>/5 từ {rows.length} phản hồi
        </span>
      </PanelTitle>
      <ul className="fb-stars">
        {[5, 4, 3, 2, 1].map((n) => {
          const count = rows.filter((w) => w.rating === n).length;
          return (
            <li key={n}>
              <span className="inline-flex items-center gap-1">
                {n} <Icon name="star" filled className="h-3.5 w-3.5 text-amber-500" />
                <span className="sr-only">sao</span>
              </span>
              <span className="pg-track">
                <span className="ld-bar" style={{ width: `${(count / rows.length) * 100}%`, background: n > 3 ? "#10b981" : n > 2 ? "#f59e0b" : "#ef4444" }} />
              </span>
              <b className="text-right">{count}</b>
            </li>
          );
        })}
      </ul>
      <div>
        <div aria-hidden className="flex h-3 gap-0.5 overflow-hidden rounded-full">
          {mix.filter((m) => m.count > 0).map((m) => (
            <span key={m.key} style={{ flex: m.count, background: m.color }} />
          ))}
        </div>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
          {mix.map((m) => (
            <span key={m.key} className="inline-flex items-center gap-1.5">
              <i aria-hidden className="h-2 w-2 rounded-[3px]" style={{ background: m.color }} />
              {m.short} <b className="text-slate-900">{m.count}</b>
            </span>
          ))}
        </p>
      </div>
    </section>
  );
}
