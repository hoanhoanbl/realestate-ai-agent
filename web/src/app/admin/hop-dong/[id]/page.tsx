"use client";

import { useParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type CSSProperties } from "react";
import ContractActions from "@/components/contract-detail/ContractActions";
import ContractHero from "@/components/contract-detail/ContractHero";
import { ArchivePanel, ContractHouse, MoneyPanel, PartiesPanel, ReviewPanel, SignaturePanel, type ContractReview } from "@/components/contract-detail/ContractSide";
import ContractDocument from "@/components/ContractDocument";
import { Alert, BackLink, Icon, Skeleton } from "@/components/ui";
import { ApiError, getContract, getLeadEvents, type ContractDetail, type LeadEvent } from "@/lib/api";
import { useSession } from "@/lib/auth";

const POLL_MS = 4000;
const enter = (i: number) => ({ "--i": i }) as CSSProperties;

function parseReview(raw: string | null): ContractReview | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// useParams() cần nằm trong Suspense vì `id` chỉ biết lúc người dùng mở trang
export default function ContractDetailPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <ContractDetailContent />
    </Suspense>
  );
}

function ContractDetailContent() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const invalidId = !Number.isInteger(id) || id <= 0;
  const session = useSession();

  const [contract, setContract] = useState<ContractDetail | null>(null);
  const [events, setEvents] = useState<LeadEvent[]>([]);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // Giờ lúc tải dữ liệu gần nhất (trang tự tải lại mỗi 4 giây), để biết hợp đồng đã chờ soạn bao lâu
  const [loadedAt, setLoadedAt] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (invalidId) return;
    let cancelled = false;
    function load() {
      getContract(id)
        .then((data) => {
          if (cancelled) return;
          setContract(data);
          setLoadedAt(Date.now());
          setError(null);
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
            setBlocked(e.status === 404 ? "Không tìm thấy hợp đồng." : e.message);
            clearInterval(timer);
          }
          else setError(e instanceof Error ? e.message : "Lỗi không xác định.");
        });
    }
    const timer = setInterval(load, POLL_MS);
    load();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [id, invalidId, version]);

  // Giờ soạn xong và giờ duyệt nằm trong lịch sử của khách; lỗi thì chỉ thiếu giờ, không hỏng trang
  const leadId = contract?.leadId;
  const status = contract?.status;
  useEffect(() => {
    if (leadId === undefined) return;
    let cancelled = false;
    getLeadEvents(leadId)
      .then((data) => {
        if (!cancelled) setEvents(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [leadId, status]);

  const back = <BackLink href="/admin/hop-dong">Danh sách hợp đồng</BackLink>;

  if (invalidId || blocked) {
    return (
      <section>
        {back}
        <Alert tone="info" className="mt-4">{blocked ?? "Không tìm thấy hợp đồng."}</Alert>
      </section>
    );
  }

  const isManager = session?.user.role === "MANAGER";
  // Huỷ sau khi ký vẫn giữ chữ ký và bản lưu
  const signed = contract?.status === "SIGNED" || contract?.status === "CANCELLED";
  const drafting = contract?.status === "DRAFTING";

  return (
    <section className="ld-root">
      {back}
      {error && <Alert className="mt-2">{error}</Alert>}
      {!contract && !error && <Skeleton className="mt-3 h-96 rounded-2xl" />}
      {contract && (
        <div className="ct-grid mt-2">
          <div className="ld-hero-wrap adm-enter" style={enter(0)}>
            <ContractHero contract={contract} events={events} />
          </div>

          <div className="ct-col">
            <ContractActions key={contract.id} contract={contract} isManager={isManager} stuck={drafting && loadedAt - new Date(contract.createdAt).getTime() > 60_000} onChanged={reload} />
            <div className="adm-enter" style={enter(2)}>
              <MoneyPanel contract={contract} />
            </div>
            <div className="adm-enter ct-fill" style={enter(3)}>
              {signed ? <ContractHouse contract={contract} /> : <PartiesPanel contract={contract} />}
            </div>
          </div>

          <div className="ct-paper adm-enter" style={enter(3)}>
            <section aria-label="Toàn văn hợp đồng" className="adm-panel ld-side-in">
              <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
                <Icon name="contract" className="h-[19px] w-[19px] text-brand-700" />
                <h2 className="text-[15px] font-bold text-slate-900">Toàn văn hợp đồng</h2>
                <span className="ml-auto text-xs text-slate-500">Khổ A4</span>
              </div>
              {/* tabIndex: khung cuộn phải cuộn được bằng bàn phím */}
              <div className="ct-desk" tabIndex={0} role="group" aria-label="Nội dung hợp đồng, cuộn để đọc">
                {contract.content ? (
                  <ContractDocument
                    data={{
                      id: contract.id,
                      content: contract.content,
                      status: contract.status,
                      approvedBy: contract.approvedBy,
                      signerName: contract.signerName,
                      signature: contract.signature,
                      signedAt: contract.signedAt,
                      signedIp: contract.signedIp,
                      cancelledAt: contract.cancelledAt,
                    }}
                  />
                ) : drafting ? (
                  <div role="status" className="mx-auto max-w-[210mm] space-y-3.5 rounded bg-white p-8 shadow-card sm:p-14">
                    <p className="flex items-center justify-center gap-2 pb-4 text-center font-semibold text-slate-600">
                      <Icon name="sparkles" className="h-5 w-5" /> AI đang soạn hợp đồng, thường khoảng 30 giây
                    </p>
                    {["w-3/5 mx-auto", "w-2/5 mx-auto", "w-11/12", "w-full", "w-10/12", "w-full", "w-3/4", "w-11/12", "w-full", "w-10/12", "w-3/5", "w-full"].map((w, i) => (
                      <Skeleton key={i} className={`h-3 ${w}`} />
                    ))}
                  </div>
                ) : (
                  <p className="p-8 text-center text-sm text-slate-500">Hợp đồng dừng trước khi soạn xong nên chưa có nội dung.</p>
                )}
              </div>
            </section>
          </div>

          <div className="ct-col">
            {signed && (
              <>
                <div className="adm-enter" style={enter(3)}>
                  <SignaturePanel contract={contract} />
                </div>
                <div className="adm-enter" style={enter(4)}>
                  <ArchivePanel contract={contract} isManager={isManager} onChanged={reload} />
                </div>
              </>
            )}
            <div className={`adm-enter ${signed ? "ct-fill" : ""}`} style={enter(5)}>
              <ReviewPanel review={parseReview(contract.aiReview)} drafting={drafting} />
            </div>
            {!signed && (
              <div className="adm-enter ct-fill" style={enter(6)}>
                <ContractHouse contract={contract} />
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
