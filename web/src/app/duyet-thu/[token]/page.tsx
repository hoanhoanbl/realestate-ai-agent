"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import LeadStatusBadge from "@/components/LeadStatusBadge";
import { Alert, Button, CARD, Field, Icon, INPUT, Skeleton } from "@/components/ui";
import {
  ApiError,
  confirmLadderLink,
  getLadderLink,
  LADDER_EMAIL_MAX_LENGTH,
  type LadderDecision,
  type LadderLinkInfo,
  type LadderLinkRefusal,
  type LadderSuggestionAction,
} from "@/lib/api";

// Sale mở từ lời nhắc của luồng 9 (Telegram, email). Không cần đăng nhập, token trong link có chữ ký.
// Mở trang chỉ xem; thư chỉ đi khi bấm "Gửi cho khách", để trình quét link của email không tự gửi.
// Không hiện số điện thoại hay email của khách (api-contract.md mục 3.10).
export default function LadderLinkPage() {
  return (
    <Suspense fallback={<Skeleton className="mx-auto mt-8 h-64 max-w-md" />}>
      <LadderLinkContent />
    </Suspense>
  );
}

const ACTION_LABELS: Record<LadderSuggestionAction, string> = {
  CALL: "Gọi điện cho khách",
  SEND_EMAIL: "Gửi thư cho khách",
  OFFER_VIEWING: "Mời khách xem căn khác",
  WAIT: "Chờ thêm, chưa cần làm gì",
};

const REFUSAL_TEXT: Record<LadderLinkRefusal, string> = {
  NO_CONSENT: "Khách chưa cấp quyền nhận email chăm sóc hồ sơ nên hệ thống không gửi thư được. Hãy liên hệ trực tiếp với khách.",
  NO_EMAIL: "Khách không có email nên hệ thống không gửi thư được. Hãy liên hệ trực tiếp với khách.",
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-full flex-1 bg-slate-100 px-4 py-8">
      <div className="mx-auto max-w-md min-w-0">{children}</div>
    </main>
  );
}

function AdminLink() {
  return (
    <Link href="/admin/leads" className="inline-flex min-h-11 items-center font-medium text-brand-600 hover:underline">
      Mở trang quản trị
    </Link>
  );
}

function Notice({ tone, title, children }: { tone: "success" | "neutral"; title: string; children: React.ReactNode }) {
  const style =
    tone === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : "border-slate-200 bg-white text-slate-800";
  return (
    <div className={`rounded-xl border p-6 ${style}`} role="status">
      <h1 className="text-xl font-bold [overflow-wrap:anywhere]">{title}</h1>
      <div className="mt-2 text-sm [overflow-wrap:anywhere]">{children}</div>
      <div className="mt-4">
        <AdminLink />
      </div>
    </div>
  );
}

function kindTitle(info: LadderLinkInfo): string {
  if (info.kind === "REACH") return `Nhắc liên hệ khách, ngày ${info.step ?? ""}`.trim();
  return "Khách im lặng, cần chăm lại";
}

function LadderLinkContent() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<LadderLinkInfo | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<LadderDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ decision: LadderDecision; already: boolean } | null>(null);

  // Đang xem dở mà tải lại hỏng thì giữ nguyên trang và lỗi của thao tác vừa bấm
  const reload = () =>
    getLadderLink(token).then(setInfo, (e: unknown) => {
      if (e instanceof ApiError && e.status === 404) setNotFound(true);
    });

  useEffect(() => {
    let cancelled = false;
    getLadderLink(token)
      .then((data) => {
        if (cancelled) return;
        setInfo(data);
        setText(data.suggestion.emailDraft ?? "");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 404) setNotFound(true);
        else setLoadError(e instanceof Error ? e.message : "Không tải được trang này.");
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function decide(decision: LadderDecision) {
    setBusy(decision);
    setError(null);
    try {
      const res = await confirmLadderLink(token, decision, decision === "SEND" ? (info?.approvedText ?? text.trim()) : undefined);
      setDone({ decision: res.decision, already: Boolean(res.already) });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không thực hiện được, hãy thử lại.");
      // Thư có thể đã được lưu duyệt dù lần gửi hỏng (502, mất mạng): tải lại để thấy đúng nội dung sẽ gửi
      await reload();
    } finally {
      setBusy(null);
    }
  }

  if (notFound) {
    return (
      <Shell>
        <Notice tone="neutral" title="Liên kết không hợp lệ">
          Liên kết này không đúng hoặc đã hết hạn. Hãy mở trang quản trị để xem hồ sơ khách.
        </Notice>
      </Shell>
    );
  }

  if (loadError) {
    return (
      <Shell>
        <Alert>{loadError}</Alert>
      </Shell>
    );
  }

  if (!info) {
    return (
      <Shell>
        <Skeleton className="h-64" />
      </Shell>
    );
  }

  if (done) {
    const title = done.already
      ? "Lời nhắc này đã được xử lý trước đó"
      : done.decision === "SEND"
        ? "Đã gửi thư cho khách"
        : "Đã bỏ qua, không gửi thư";
    const message = done.already
      ? done.decision === "SEND"
        ? "Thư cho lời nhắc này đã được gửi trước đó nên hệ thống không gửi thêm."
        : "Lời nhắc này đã được đánh dấu bỏ qua trước đó."
      : done.decision === "SEND"
        ? "Hệ thống đang gửi thư cho khách và ghi vào lịch sử hồ sơ."
        : "Không có thư nào được gửi cho khách. Bạn có thể liên hệ trực tiếp nếu cần.";
    return (
      <Shell>
        <Notice tone={done.decision === "SEND" && !done.already ? "success" : "neutral"} title={title}>
          {message}
        </Notice>
      </Shell>
    );
  }

  if (info.state === "HANDLED") {
    return (
      <Shell>
        <Notice tone="neutral" title="Lời nhắc này đã được xử lý">
          {info.handledDecision === "SKIP"
            ? `Lời nhắc cho khách ${info.leadName} đã được bỏ qua trước đó.`
            : `Lời nhắc cho khách ${info.leadName} đã được xác nhận trước đó. Hệ thống không gửi thêm thư.`}
        </Notice>
      </Shell>
    );
  }

  if (info.state === "EXPIRED") {
    return (
      <Shell>
        <Notice tone="neutral" title="Lời nhắc này không còn hiệu lực">
          <p>
            {info.invalidReason ??
              `Hồ sơ khách ${info.leadName} đã thay đổi hoặc đã có bước chăm sóc mới hơn.`}
          </p>
          <p className="mt-2 text-slate-600">
            Hệ thống đã chặn gửi nháp cũ. Hãy mở trang quản trị để xem trạng thái mới nhất của hồ sơ.
          </p>
        </Notice>
      </Shell>
    );
  }

  const { retryPending } = info;
  const trimmed = text.trim();
  const tooLong = text.length > LADDER_EMAIL_MAX_LENGTH;
  const invalid = !retryPending && (trimmed.length === 0 || tooLong);
  const { suggestion } = info;
  const canSend = info.canSend && suggestion.action !== "WAIT";
  const refusalMessage = info.refusalReason ?? (info.refusal ? REFUSAL_TEXT[info.refusal] : null);

  return (
    <Shell>
      <div className={`overflow-hidden ${CARD}`}>
        <div className="bg-brand-600 px-5 py-4 text-white">
          <p className="text-xs uppercase tracking-wide text-brand-100">{kindTitle(info)}</p>
          <h1 className="mt-1 text-lg font-bold [overflow-wrap:anywhere]">{info.leadName}</h1>
        </div>

        <div className="space-y-4 p-5 text-sm text-slate-800">
          <div className="space-y-2">
            {info.propertyName && (
              <p className="flex items-start gap-2.5">
                <Icon name="home" className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block text-xs text-slate-500">Căn nhà gần nhất</span>
                  <b>{info.propertyName}</b>
                </span>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <LeadStatusBadge status={info.leadStatus} />
              {info.assigneeName && (
                <span className="text-xs text-slate-500 [overflow-wrap:anywhere]">Phụ trách: {info.assigneeName}</span>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Gợi ý của AI</p>
            <p className="mt-1 font-semibold">{ACTION_LABELS[suggestion.action]}</p>
            <p className="mt-1 text-slate-600 [overflow-wrap:anywhere]">{suggestion.reason}</p>
          </div>

          {refusalMessage && <Alert tone="warning">{refusalMessage}</Alert>}

          {retryPending && (
            <section aria-labelledby="ladder-approved" className="space-y-2">
              <Alert tone="warning">
                {canSend
                  ? "Thư này đã được duyệt nhưng chưa gửi được. Bấm Gửi lại để gửi đúng nội dung dưới đây, hoặc Bỏ qua để huỷ thư."
                  : "Thư này đã được duyệt nhưng chưa gửi được và hiện không gửi được nữa. Bấm Bỏ qua để huỷ thư."}
              </Alert>
              <h2 id="ladder-approved" className="font-medium text-slate-700">Nội dung đã duyệt (không sửa được)</h2>
              <p className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3.5 leading-relaxed [overflow-wrap:anywhere]">{info.approvedText}</p>
            </section>
          )}

          {canSend && !retryPending && (
            <Field
              id="ladder-email"
              label="Nội dung thư gửi khách"
              hint={
                suggestion.emailDraft === null
                  ? "AI chưa soạn được nháp. Bạn có thể tự viết thư, hoặc bấm Bỏ qua."
                  : "Bạn có thể sửa lại trước khi gửi. Chỉ nhập chữ thường, không dùng HTML."
              }
            >
              <textarea
                id="ladder-email"
                className={`${INPUT} min-h-48 resize-y leading-relaxed`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={busy !== null}
              />
              <p className={`mt-1 text-right text-xs ${tooLong ? "font-medium text-red-700" : "text-slate-500"}`}>
                {text.length}/{LADDER_EMAIL_MAX_LENGTH}
              </p>
            </Field>
          )}

          {error && <Alert>{error}</Alert>}

          <div className="space-y-2">
            {canSend && (
              <Button onClick={() => decide("SEND")} disabled={busy !== null || invalid} size="lg" className="w-full">
                {busy === "SEND" ? "Đang gửi…" : retryPending ? "Gửi lại" : "Gửi cho khách"}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => decide("SKIP")}
              disabled={busy !== null}
              size={canSend ? "md" : "lg"}
              className="w-full"
            >
              {busy === "SKIP" ? "Đang xử lý…" : "Bỏ qua"}
            </Button>
          </div>

          <AdminLink />
        </div>
      </div>
    </Shell>
  );
}
