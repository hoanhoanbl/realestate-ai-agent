"use client";

import Link from "next/link";
import { useState } from "react";
import ActionCard, { ACTION_MAIN, ACTION_SIDE } from "@/components/ActionCard";
import BookViewingModal from "@/components/BookViewingModal";
import { CreateContractModal, LoseModal, NoShowModal } from "@/components/LeadActionModals";
import RescheduleControl from "@/components/RescheduleControl";
import { Icon, useConfirm } from "@/components/ui";
import { approveLead, keepViewingTime, recordAttendance, viewingDue, viewingStarted, withMail, type ActionResult, type LeadDetail } from "@/lib/api";
import { contractCode } from "@/lib/contract";
import { splitMoney } from "@/lib/overview";
import { formatShort } from "@/lib/time";

function compactMoney(value: number): string {
  const m = splitMoney(value);
  return `${m.value.toLocaleString("vi-VN", { maximumFractionDigits: m.decimals })} ${m.unit}`;
}

const BAR = "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white disabled:opacity-60";

// Các việc nhân viên làm với một khách, tuỳ trạng thái hiện tại. Lịch được chốt ngay khi bấm; thư cho khách do n8n gửi sau,
// thư không gửi được thì câu báo nhắc nhân viên gọi khách.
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
  const [popup, setPopup] = useState<"lose" | "no-show" | "contract" | "book" | null>(null);
  const [message, setMessage] = useState<ActionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();

  async function run(key: string, action: () => Promise<ActionResult>) {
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
  const finish = (text: string, call?: boolean) => {
    setError(null);
    setMessage({ text, call });
    onChanged();
  };

  const viewing = lead.viewing;
  const viewingPending = viewing !== null && viewing.status === "NEW";
  const due = viewing !== null && viewingDue(viewing.viewingTime);
  const awaiting = lead.status === "NEW" && viewingPending;
  const propertyClosed = lead.property?.status === "SOLD" || lead.property?.status === "HIDDEN";
  const canApprove = awaiting && !lead.approvalBlocked && !due && !propertyClosed;
  // Ghi nhận buổi xem: khách đã chốt lịch, buổi xem chưa ghi nhận. "Có đến" từ 30 phút trước giờ hẹn, "không đến" từ giờ hẹn
  const attendancePending = lead.status === "CONFIRMED" && viewingPending;
  const started = viewing !== null && viewingStarted(viewing.viewingTime);
  const canMarkViewed = attendancePending && started;
  // Đang cọc thì không đóng lead được: quản lý từ chối hợp đồng trước, khách tự về "Đã xem nhà" (BF-06)
  const depositing = lead.status === "DEPOSIT";
  const signed = lead.status === "SIGNED";
  const lost = lead.status === "LOST";
  const canLose = !signed && !lost && !depositing;
  // Quá giờ hẹn thì dùng "Khách không đến > Hẹn lại" để còn ghi nhận lần vắng mặt
  const canReschedule = (lead.status === "NEW" || (lead.status === "CONFIRMED" && !due)) && viewingPending;
  const canBook = !signed && !lost && !depositing && !viewingPending;
  const request = viewingPending ? lead.rescheduleRequest : null;
  const canCreateContract = lead.status === "VIEWED" && lead.property !== null;

  const approve = () =>
    run("approve", async () => {
      const r = await approveLead(lead.id);
      return withMail("Đã chốt lịch xem.", r.mail, "Khách đang được gửi thư xác nhận.");
    });
  async function keepTime(viewingId: number) {
    const ok = await ask({
      title: "Giữ nguyên giờ cũ?",
      description: `Khách đã đồng ý vẫn xem nhà lúc ${when}. ${lead.email ? "Khách sẽ nhận thư báo lịch không đổi." : ""}`,
      confirmLabel: "Giữ giờ cũ",
      icon: "clock",
    });
    if (!ok) return;
    await run("keep", async () => withMail("Đã xử lý yêu cầu, giữ giờ cũ.", (await keepViewingTime(viewingId)).mail, "Khách đang được gửi thư báo lịch không đổi."));
  }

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
        : request && !due
          ? [`Khách xin đổi giờ buổi ${when}`, "Gọi khách. Hẹn được giờ mới thì bấm Đổi giờ; khách đồng ý giờ cũ thì bấm Đã xử lý."]
          : canApprove
            ? [`Duyệt lịch xem ${when}`, lead.email ? "Duyệt xong khách nhận thư xác nhận ngay." : "Khách không có email: duyệt xong bạn gọi điện báo khách."]
            : awaiting && due
              ? [`Lịch xem ${when} đã quá giờ mà chưa duyệt`, "Gọi khách hẹn giờ khác, đổi giờ rồi duyệt."]
              : awaiting && propertyClosed
                ? ["Căn này không còn mở bán", "Không duyệt được lịch này. Gọi khách để tư vấn căn khác."]
                : awaiting
                  ? ["AI đang chấm điểm khách", "Nút duyệt hiện khi chấm xong, chậm nhất là sau 10 phút."]
                  : canMarkViewed
                    ? [`Khách có đến buổi ${when} không?`, due ? "Ghi nhận để hệ thống hỏi cảm nhận của khách." : "Khách tới sớm thì ghi nhận luôn. Nút \"Khách không đến\" hiện khi tới giờ hẹn."]
                    : attendancePending
                      ? [`Chờ đến giờ xem ${when}`, "Nút \"Khách có đến\" hiện từ 30 phút trước giờ hẹn."]
                      : canCreateContract
                        ? ["Lập hợp đồng cho khách", `Khách đã xem ${lead.property?.name ?? "nhà"}.`]
                        : ["Liên hệ và tư vấn tiếp", "Gọi khách để nắm nhu cầu, hẹn được thì đặt lịch xem."];

  return (
    <>
      <ActionCard id="ld-actions" tone={signed ? "done" : lost ? "off" : "todo"} icon={signed ? "check" : "sparkles"} kicker={signed || lost ? "Không còn việc phải làm" : "Việc cần làm"} title={title} hint={hint}>
        {request && (
          <div className="mt-3 rounded-xl bg-white/15 p-3 text-[13px] text-white">
            <p className="[overflow-wrap:anywhere]">
              <b className="font-semibold">Khách nhắn lúc {formatShort(request.requestedAt)}:</b> {request.note || "muốn đổi giờ xem, chưa nói giờ cụ thể."}
            </p>
            <button type="button" disabled={busy !== null} onClick={() => viewing && void keepTime(viewing.id)} className={`${ACTION_SIDE} mt-2 w-full`}>
              <Icon name="check" className="h-4 w-4" />
              {busy === "keep" ? "Đang lưu..." : "Đã xử lý (giữ giờ cũ)"}
            </button>
          </div>
        )}
        {awaiting && lead.property?.status === "RESERVED" && (
          <p className="mt-3 rounded-xl bg-amber-100 p-3 text-[13px] text-amber-800">Căn này đang có người giữ cọc. Báo khách biết mình là khách dự phòng trước khi duyệt.</p>
        )}
        {lead.confirmationMail === "FAILED" && lead.status === "CONFIRMED" && !due && !message?.call && (
          <p className="mt-3 rounded-xl bg-amber-100 p-3 text-[13px] text-amber-800">
            <b className="font-semibold">Thư xác nhận giờ này chưa tới được khách.</b> Lịch vẫn được chốt, hãy gọi điện báo khách.
          </p>
        )}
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
                    return { text: "Đã ghi nhận khách có đến xem nhà." };
                  })
                }
                className={`${ACTION_MAIN} w-full`}
              >
                <Icon name="check" className="h-4 w-4" />
                {busy === "viewed" ? "Đang lưu..." : "Khách có đến"}
              </button>
              {due && (
                <button type="button" disabled={busy !== null} onClick={() => setPopup("no-show")} className={`${ACTION_SIDE} flex-1`}>
                  Khách không đến
                </button>
              )}
            </>
          )}
          {canCreateContract && (
            <button type="button" onClick={() => setPopup("contract")} className={`${ACTION_MAIN} w-full`}>
              <Icon name="contract" className="h-4 w-4" />
              Tạo hợp đồng đặt cọc
            </button>
          )}
          {canBook && (
            <button type="button" disabled={busy !== null} onClick={() => setPopup("book")} className={`${canCreateContract ? ACTION_SIDE : ACTION_MAIN} flex-1`}>
              <Icon name="calendar" className="h-4 w-4" />
              Đặt lịch xem
            </button>
          )}
          {canReschedule && viewing && (
            <RescheduleControl
              viewingId={viewing.id}
              propertyId={viewing.propertyId}
              currentTime={viewing.viewingTime}
              confirmed={lead.status === "CONFIRMED"}
              subject={lead.name}
              onDone={(_, result) => finish(result.text, result.call)}
              className={`${canApprove || canMarkViewed ? ACTION_SIDE : ACTION_MAIN} flex-1`}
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
        {message && (
          <p role="status" className={`mt-3 flex items-start gap-2 rounded-lg p-2 text-sm ${message.call ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>
            <Icon name={message.call ? "phone" : "check"} className="mt-0.5 h-4 w-4 shrink-0" />
            {message.text}
          </p>
        )}
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      </ActionCard>

      <LoseModal lead={lead} open={popup === "lose"} onClose={() => setPopup(null)} onDone={finish} />
      <NoShowModal lead={lead} open={popup === "no-show"} onClose={() => setPopup(null)} onDone={finish} />
      <BookViewingModal lead={lead} open={popup === "book"} onClose={() => setPopup(null)} onDone={finish} />
      {dialog}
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
