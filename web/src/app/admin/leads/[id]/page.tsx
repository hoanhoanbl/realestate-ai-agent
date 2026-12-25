"use client";

import { useParams } from "next/navigation";
import { Suspense, useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import LeadActions from "@/components/LeadActions";
import { LeadContactSection } from "@/components/LeadContactPanel";
import { LeadOwner } from "@/components/LeadAssignmentPanel";
import FeedbackWorkPanel from "@/components/FeedbackWorkPanel";
import Insights from "@/components/lead-detail/Insights";
import LeadEdit from "@/components/lead-detail/LeadEdit";
import LeadHero from "@/components/lead-detail/LeadHero";
import LeadReopen from "@/components/lead-detail/LeadReopen";
import PropertyPanel from "@/components/lead-detail/PropertyPanel";
import TimelinePanel from "@/components/lead-detail/TimelinePanel";
import { BackLink, Icon, Money, Skeleton, type IconName } from "@/components/ui";
import {
  ApiError,
  formatDateTime,
  getContract,
  getContracts,
  getLead,
  getLeadEvents,
  getLeadFeedback,
  sourceLabel,
  type ContractDetail,
  type Feedback,
  type LeadDetail,
  type LeadEvent,
} from "@/lib/api";
import { LEADS_QUERY_KEY } from "@/lib/customer";
import { formatShort } from "@/lib/time";

// Tự tải lại để khi nhân viên bấm Duyệt trong email thì dòng APPROVED hiện ngay
const POLL_MS = 5000;

// Hiệu ứng vào trang chạy một lần: các khối giữ nguyên khi trang tự tải lại
const enter = (i: number) => ({ "--i": i }) as CSSProperties;

function Row({ icon, label, children }: { icon: IconName; label: string; children: React.ReactNode }) {
  return (
    <div className="ld-row">
      <Icon name={icon} className="h-[18px] w-[18px] shrink-0 text-brand-700" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-slate-500">{label}</p>
        <p className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{children}</p>
      </div>
    </div>
  );
}

// Quay về danh sách với đúng bộ lọc vừa dùng
function BackToList() {
  const query = useSyncExternalStore(() => () => {}, () => sessionStorage.getItem(LEADS_QUERY_KEY) ?? "", () => "");
  return <BackLink href={query ? `/admin/leads?${query}` : "/admin/leads"}>Danh sách khách</BackLink>;
}

function NotFound({ message }: { message: string }) {
  return (
    <section>
      <BackToList />
      <p className="mt-6 rounded-lg bg-slate-50 p-4 text-slate-700 ring-1 ring-slate-200">{message}</p>
    </section>
  );
}

// useParams() cần nằm trong Suspense vì `id` chỉ biết lúc người dùng mở trang
export default function LeadDetailPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <LeadDetailContent />
    </Suspense>
  );
}

function LeadDetailContent() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const invalidId = !Number.isInteger(id) || id <= 0;

  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [events, setEvents] = useState<LeadEvent[]>([]);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [contract, setContract] = useState<ContractDetail | null>(null);
  // Không mở được: khách không có, hoặc do người khác phụ trách (kể cả vừa được chuyển đi lúc đang mở)
  const [blocked, setBlocked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // tăng lên để tải lại ngay sau khi nhân viên bấm một nút
  const [version, setVersion] = useState(0);
  const changed = () => setVersion((v) => v + 1);

  useEffect(() => {
    if (invalidId) return;
    let cancelled = false;

    function load() {
      Promise.all([getLead(id), getLeadEvents(id), getLeadFeedback(id)])
        .then(([leadData, eventData, feedbackData]) => {
          if (cancelled) return;
          setLead(leadData);
          setEvents(eventData);
          setFeedback(feedbackData);
          setError(null);
          setUpdatedAt(new Date());
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
            setBlocked(e.status === 404 ? "Không tìm thấy khách." : e.message);
            clearInterval(timer);
            return;
          }
          setError(e instanceof Error ? e.message : "Lỗi không xác định.");
        });
    }

    const timer = setInterval(load, POLL_MS);
    load();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [id, invalidId, version]);

  // Khách đang cọc hoặc đã ký thì tải hợp đồng; tải lại khi có sự kiện mới. Lỗi thì ẩn thẻ hợp đồng
  const hasContract = lead?.status === "DEPOSIT" || lead?.status === "SIGNED";
  useEffect(() => {
    if (invalidId || !hasContract) return;
    let cancelled = false;
    getContracts()
      .then((rows) => {
        const row = rows.find((r) => r.leadId === id);
        return row ? getContract(row.id) : null;
      })
      .then((data) => { if (!cancelled) setContract(data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [id, invalidId, hasContract, events.length, version]);

  if (invalidId || blocked) return <NotFound message={blocked ?? "Không tìm thấy khách."} />;

  const shownContract = hasContract && contract?.leadId === id ? contract : null;

  return (
    <section className="ld-root pb-20 lg:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <BackToList />
        {updatedAt && <p className="text-xs text-slate-600">Cập nhật lúc {updatedAt.toLocaleTimeString("vi-VN")} (tự tải lại mỗi 5 giây)</p>}
      </div>

      {error && (
        <p role="alert" className="mt-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 ring-1 ring-red-200">{error}</p>
      )}
      {notice && lead?.status !== "LOST" && (
        <p role="status" className="mt-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 ring-1 ring-emerald-200">{notice}</p>
      )}
      {lead === null && !error && <Skeleton className="mt-3 h-96 rounded-2xl" />}

      {lead !== null && (
        <div className="ld-grid mt-2">
          <div className="ld-hero-wrap adm-enter" style={enter(0)}>
            <LeadHero lead={lead} events={events} />
          </div>

          <div className="ld-col ld-left">
            <LeadActions
              key={lead.id}
              lead={lead}
              contractId={shownContract?.id ?? null}
              deposit={shownContract?.depositAmount}
              signedAt={shownContract?.signedAt}
              onChanged={changed}
            />
            {lead.status === "LOST" && (
              <LeadReopen
                lead={lead}
                onChanged={() => {
                  setNotice("Đã mở lại khách. Hạn phản hồi được tính lại từ bây giờ.");
                  changed();
                }}
              />
            )}
            <div className="adm-enter ld-grow" style={enter(2)}>
              <section aria-label="Hồ sơ khách" className="adm-panel h-full px-4 py-1">
                <LeadEdit key={`edit-${lead.id}`} lead={lead} onChanged={changed} />
                <Row icon="mail" label="Email">{lead.email ?? "Chưa cung cấp"}</Row>
                <div className="grid grid-cols-2 gap-x-3">
                  <Row icon="chart" label="Ngân sách"><Money value={lead.budget} /></Row>
                  <Row icon="externalLink" label="Nguồn">{sourceLabel(lead.source)}</Row>
                </div>
                <div className="grid grid-cols-2 gap-x-3">
                  <Row icon="star" label="Nhu cầu">{lead.needs ?? "Chưa ghi"}</Row>
                  <Row icon="clock" label="Tạo lúc"><span title={formatDateTime(lead.createdAt)}>{formatShort(lead.createdAt)}</span></Row>
                </div>
                <LeadContactSection lead={lead} onChanged={changed} />
                <LeadOwner key={lead.id} lead={lead} onChanged={changed} />
              </section>
            </div>
          </div>

          <div className="ld-col ld-mid">
            <div className="adm-enter ld-grow ld-house-wrap" style={enter(3)}>
              <PropertyPanel lead={lead} />
            </div>
            <div className="adm-enter ld-insights-wrap" style={enter(4)}>
              <Insights lead={lead} feedback={feedback} contract={shownContract} onChanged={changed} />
            </div>
            {!feedback?.submittedAt && (
              // Khách chưa gửi cảm nhận mà đã có việc chăm sóc thì vẫn phải thấy
              <div className="ld-insights-wrap empty:hidden">
                <FeedbackWorkPanel key={`${lead.id}:${lead.assignedUserId}`} leadId={lead.id} ownerId={lead.assignedUserId} onChanged={changed} />
              </div>
            )}
          </div>

          <div className="ld-side adm-enter" style={enter(5)}>
            <TimelinePanel key={lead.id} lead={lead} events={events} onChanged={changed} />
          </div>
        </div>
      )}
    </section>
  );
}
