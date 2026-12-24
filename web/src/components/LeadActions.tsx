"use client";

import Link from "next/link";
import { useState } from "react";
import ActionCard, { ACTION_MAIN, ACTION_SIDE } from "@/components/ActionCard";
import { CreateContractModal, LoseModal, NoShowModal } from "@/components/LeadActionModals";
import RescheduleControl from "@/components/RescheduleControl";
import { Icon } from "@/components/ui";
import { approveLead, recordAttendance, viewingStarted, type LeadDetail } from "@/lib/api";
import { contractCode } from "@/lib/contract";
import { splitMoney } from "@/lib/overview";
import { formatShort } from "@/lib/time";

function compactMoney(value: number): string {
  const m = splitMoney(value);
  return `${m.value.toLocaleString("vi-VN", { maximumFractionDigits: m.decimals })} ${m.unit}`;
}

const BAR = "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white disabled:opacity-60";

// Các việc nhân viên làm với một khách, tuỳ trạng thái hiện tại. Duyệt lịch vẫn do n8n xử lý (gửi email, ghi log).
export default function LeadActions({
  lead,
  contractId,
  deposit,
  signedAt,
  onChanged,
}: {
  lead: LeadDetail;
  // Hợp đồng của khách (trang tải sẵn khi khách đang cọc hoặc đã ký)
  contractId: number | null;
  deposit?: string | number | null;
  signedAt?: string | null;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [popup, setPopup] = useState<"lose" | "no-show" | "contract" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<string>) {
    setBusy(key);
    setError(null);
    setMessage(null);
    try {
      setMessage(await action());
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Thao tác thất bại.");
    } finally {
      setBusy(null);
    }
  }
  const finish = (text: string) => {
    setError(null);
    setMessage(text);
    onChanged();
  };

  const viewing = lead.viewing;
  const viewingPending = viewing !== null && viewing.status === "NEW";
  const canApprove = lead.status === "NEW" && lead.automationStatus !== "PENDING" && viewingPending;
  // Ghi nhận buổi xem: khách đã chốt lịch, buổi xem chưa ghi nhận, và đã tới giờ (sớm nhất 30 phút trước giờ hẹn)
  const attendancePending = lead.status === "CONFIRMED" && viewingPending;
  const started = viewing !== null && viewingStarted(viewing.viewingTime);
  const canMarkViewed = attendancePending && started;
  // Đang cọc thì không đóng lead được: quản lý từ chối hợp đồng trước, khách tự về "Đã xem nhà" (BF-06)
  const depositing = lead.status === "DEPOSIT";
  const signed = lead.status === "SIGNED";
  const lost = lead.status === "LOST";
  const canLose = !signed && !lost && !depositing;
  // Quá giờ hẹn thì dùng "Khách không đến > Hẹn lại" để còn ghi nhận lần vắng mặt
  const canReschedule = (lead.status === "NEW" || (lead.status === "CONFIRMED" && !started)) && viewingPending;
  const canCreateContract = lead.status === "VIEWED" && lead.property !== null;

  const approve = () =>
    run("approve", async () => {
      const r = await approveLead(lead.id);
      return r.via === "resume" ? "Đã duyệt. Email xác nhận đã gửi cho khách." : "Đã gửi yêu cầu chốt lịch cho n8n. Vài giây nữa trạng thái sẽ cập nhật.";
    });

  const when = viewing ? formatShort(viewing.viewingTime) : "";
  const contractHref = contractId !== null ? `/admin/hop-dong/${contractId}` : null;

  // Một câu nói rõ việc lúc này là gì
  const [title, hint] = signed
    ? [
        deposit != null ? `Khách đã ký cọc ${compactMoney(Number(deposit))}` : "Khách đã ký hợp đồng cọc",
        contractId !== null ? `Hợp đồng ${contractCode(contractId)}${signedAt ? `, ký lúc ${formatShort(signedAt)}` : ""}.` : "",
      ]
    : lost
      ? ["Khách đã đóng", "Không còn việc phải làm với hồ sơ này."]
      : depositing
        ? ["Đang làm hợp đồng đặt cọc", "Muốn đóng khách thì quản lý từ chối hợp đồng trước; khách sẽ về \"Đã xem nhà\" và căn mở bán lại."]
        : canApprove
          ? [`Duyệt lịch xem ${when}`, "Duyệt xong khách nhận thư xác nhận ngay."]
          : lead.status === "NEW" && lead.automationStatus === "PENDING"
            ? ["AI đang chấm điểm khách", "Nút duyệt hiện khi chấm xong."]
            : canMarkViewed
              ? [`Khách có đến buổi ${when} không?`, "Ghi nhận để hệ thống hỏi cảm nhận của khách."]
              : attendancePending
                ? [`Chờ đến giờ xem ${when}`, "Nút ghi nhận khách có đến hay không hiện từ 30 phút trước giờ hẹn."]
                : canCreateContract
                  ? ["Lập hợp đồng cho khách", `Khách đã xem ${lead.property?.name ?? "nhà"}.`]
                  : ["Liên hệ và tư vấn tiếp", "Gọi khách để nắm nhu cầu rồi hẹn lịch xem."];

  return (
    <>
      <ActionCard id="ld-actions" tone={signed ? "done" : lost ? "off" : "todo"} icon={signed ? "check" : "sparkles"} kicker={signed || lost ? "Không còn việc phải làm" : "Việc cần làm"} title={title} hint={hint}>
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
          {canApprove && (
            <button type="button" disabled={busy !== null} onClick={approve} className={`${ACTION_MAIN} w-full`}>
              <Icon name="check" className="h-4 w-4" />
              {busy === "approve" ? "Đang duyệt..." : "Duyệt lịch xem"}
            </button>
          )}
          {canMarkViewed && viewing && (
            <>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  run("viewed", async () => {
                    await recordAttendance(viewing.id, { outcome: "ATTENDED" });
                    return "Đã ghi nhận khách có đến xem nhà.";
                  })
                }
                className={`${ACTION_MAIN} w-full`}
              >
                <Icon name="check" className="h-4 w-4" />
                {busy === "viewed" ? "Đang lưu..." : "Khách có đến"}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => setPopup("no-show")} className={`${ACTION_SIDE} flex-1`}>
                Khách không đến
              </button>
            </>
          )}
          {canCreateContract && (
            <button type="button" onClick={() => setPopup("contract")} className={`${ACTION_MAIN} w-full`}>
              <Icon name="contract" className="h-4 w-4" />
              Tạo hợp đồng đặt cọc
            </button>
          )}
          {canReschedule && viewing && (
            <RescheduleControl
              viewingId={viewing.id}
              propertyId={viewing.propertyId}
              currentTime={viewing.viewingTime}
              confirmed={lead.status === "CONFIRMED"}
              subject={lead.name}
              onDone={() => finish("Đã đổi giờ xem nhà.")}
              className={`${canApprove ? ACTION_SIDE : ACTION_MAIN} flex-1`}
            />
          )}
          {canLose && (
            <button type="button" disabled={busy !== null} onClick={() => setPopup("lose")} className={`${ACTION_SIDE} flex-1`}>
              Không mua
            </button>
          )}
          {(depositing || signed) && contractHref && (
            <Link href={contractHref} className={`${ACTION_MAIN} flex-1 ${signed ? "!text-[#065f46]" : ""}`}>
              <Icon name="contract" className="h-4 w-4" />
              Xem hợp đồng
            </Link>
          )}
          {signed && contractHref && (
            <Link href={`${contractHref}/in`} target="_blank" className={ACTION_SIDE}>
              <Icon name="printer" className="h-4 w-4" />
              In
            </Link>
          )}
        </div>
        {message && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{message}</p>}
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      </ActionCard>

      <LoseModal lead={lead} open={popup === "lose"} onClose={() => setPopup(null)} onDone={finish} />
      <NoShowModal lead={lead} open={popup === "no-show"} onClose={() => setPopup(null)} onDone={finish} />
      <CreateContractModal lead={lead} open={popup === "contract"} onClose={() => setPopup(null)} onDone={finish} />

      {/* Điện thoại: nút gọi và việc chính luôn nằm ở đáy màn hình */}
      <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-slate-200 bg-white p-3 lg:hidden">
        <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} className={`${BAR} bg-[#047857]`}>
          <Icon name="phone" className="h-4 w-4" />
          Gọi
        </a>
        {canApprove ? (
          <button type="button" disabled={busy !== null} onClick={approve} className={`${BAR} bg-brand-600`}>
            {busy === "approve" ? "Đang duyệt..." : "Duyệt lịch xem"}
          </button>
        ) : canCreateContract ? (
          <button type="button" onClick={() => setPopup("contract")} className={`${BAR} bg-brand-600`}>
            Tạo hợp đồng
          </button>
        ) : (depositing || signed) && contractHref ? (
          <Link href={contractHref} className={`${BAR} bg-brand-600`}>
            Xem hợp đồng
          </Link>
        ) : lost ? null : (
          <button type="button" onClick={() => document.getElementById("ld-actions")?.scrollIntoView({ block: "start" })} className={`${BAR} bg-brand-600`}>
            Việc cần làm
          </button>
        )}
      </div>
    </>
  );
}
