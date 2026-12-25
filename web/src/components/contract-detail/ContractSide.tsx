"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import PropertyImage from "@/components/PropertyImage";
import { Avatar, Badge, Icon, Money, rowActionClass, useConfirm, type IconName } from "@/components/ui";
import { downloadSignedFile, formatDateTime, PROPERTY_STATUS_LABELS, retryContractArchive, type ContractDetail, type PropertyStatus } from "@/lib/api";
import { formatNumber } from "@/lib/property";

export interface ContractReview {
  riskLevel: string;
  notes: string[];
  aiUsed: boolean;
}

function Panel({ icon, title, badge, className = "", children }: { icon: IconName; title: string; badge?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={`adm-panel ld-card ${className}`}>
      <div className="flex items-center gap-2">
        <Icon name={icon} className="h-[19px] w-[19px] shrink-0 text-brand-700" />
        <h2 className="whitespace-nowrap text-[15px] font-bold text-slate-900">{title}</h2>
        {badge && <span className="ml-auto">{badge}</span>}
      </div>
      {children}
    </section>
  );
}

// ---- Giá và tiền cọc ----

export function MoneyPanel({ contract: c }: { contract: ContractDetail }) {
  const listed = Number(c.propertyPrice);
  const agreed = c.agreedPrice != null ? Number(c.agreedPrice) : null;
  const price = agreed ?? listed;
  const top = Math.max(listed, price) || 1;
  const off = agreed !== null && listed > 0 ? Math.round((agreed / listed - 1) * 100) : 0;
  // Cùng mức 20% với phần rà soát tự động của n8n
  const odd = Math.abs(off) > 20;
  const bar = (label: string, value: number, tone: string) => (
    <div>
      <p className="flex items-baseline justify-between gap-2 text-xs text-slate-500">
        {label} <Money value={value} />
      </p>
      <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-100">
        <span className={`ld-bar block h-full rounded-full ${tone}`} style={{ width: `${(value / top) * 100}%` }} />
      </div>
    </div>
  );
  return (
    <Panel icon="cash" title="Giá và tiền cọc">
      <div>
        <p className="text-xs text-slate-500">
          Tiền cọc
          {price > 0 && (
            <>
              , bằng {((Number(c.depositAmount) / price) * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}% {agreed !== null ? "giá thoả thuận" : "giá căn"}
            </>
          )}
        </p>
        <p className="leading-tight [&>span]:text-[27px] [&>span]:tracking-tight">
          <Money value={c.depositAmount} />
        </p>
      </div>
      {agreed !== null && bar("Giá thoả thuận", agreed, odd ? "bg-amber-500" : "bg-emerald-500")}
      {bar(agreed !== null ? "Giá niêm yết" : "Giá căn này", listed, "bg-blue-600")}
      {odd && (
        <p className="flex items-center gap-2 rounded-xl bg-amber-100 px-3 py-2 text-xs font-medium text-amber-800">
          <Icon name="alert" className="h-4 w-4 shrink-0" />
          {off > 0 ? "Cao" : "Thấp"} hơn niêm yết {Math.abs(off)}%, nên kiểm lại.
        </p>
      )}
      {c.holdUntil && (
        <p className="flex justify-between gap-3 border-t border-slate-200 pt-2 text-[13px] text-slate-600">
          Giữ căn đến <span className="font-semibold text-slate-900">{formatDateTime(c.holdUntil)}</span>
        </p>
      )}
    </Panel>
  );
}

// ---- Căn nhà ----

export function ContractHouse({ contract: c }: { contract: ContractDetail }) {
  const p = c.property;
  if (!p) return <PartiesPanel contract={c} />;
  const status = p.status as PropertyStatus;
  return (
    <section aria-label="Căn nhà" className="adm-panel ld-house flex flex-col">
      <div className="relative min-h-20 flex-1 overflow-hidden">
        <PropertyImage property={p} showType={false} className="!absolute inset-0 h-full w-full" />
        <span className="absolute left-3 top-3 z-10">
          <Badge tone={status === "RESERVED" ? "amber" : status === "SOLD" ? "purple" : status === "AVAILABLE" ? "green" : "neutral"}>{PROPERTY_STATUS_LABELS[status] ?? status}</Badge>
        </span>
      </div>
      <div className="px-4 pb-2 pt-2.5">
        <p className="font-bold text-slate-900">{p.name}</p>
        <p className="mt-0.5 text-xs text-slate-500">
          {formatNumber(p.area)} m² · {p.address}
        </p>
        {c.lead && (
          <Link href={`/admin/leads/${c.lead.id}`} className="group mt-2 flex min-h-11 items-center gap-2.5 border-t border-slate-200 pt-2">
            <Avatar name={c.lead.name} size="sm" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-slate-900 group-hover:text-brand-700">{c.lead.name}</span>
              <span className="block text-xs text-slate-500">Bên đặt cọc · {c.lead.phone}</span>
            </span>
          </Link>
        )}
      </div>
    </section>
  );
}

// ---- Các bên ----

export function PartiesPanel({ contract: c }: { contract: ContractDetail }) {
  const rows: [IconName, string, string][] = [
    ["building", "RealEstate AI", "Bên nhận đặt cọc (A)"],
    ["user", c.lead?.name ?? "–", `Bên đặt cọc (B)${c.lead ? ` · ${c.lead.phone}` : ""}`],
    ["pencil", c.createdBy ?? "–", "Người lập hợp đồng"],
  ];
  return (
    <Panel icon="users" title="Các bên">
      <ul className="flex flex-1 flex-col">
        {rows.map(([icon, name, role]) => (
          <li key={role} className="flex min-h-12 flex-1 items-center gap-3 border-t border-slate-200">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-blue-100 text-blue-700">
              <Icon name={icon} className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-semibold text-slate-900">{name}</span>
              <span className="block text-xs text-slate-500">{role}</span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ---- Rà soát tự động ----

const RISK: Record<string, { label: string; tone: "green" | "amber" | "red"; bars: number; bar: string }> = {
  LOW: { label: "Rủi ro thấp", tone: "green", bars: 1, bar: "bg-emerald-500" },
  MEDIUM: { label: "Rủi ro trung bình", tone: "amber", bars: 2, bar: "bg-amber-500" },
  HIGH: { label: "Rủi ro cao", tone: "red", bars: 3, bar: "bg-rose-600" },
};

export function ReviewPanel({ review, drafting }: { review: ContractReview | null; drafting: boolean }) {
  if (!review) {
    return (
      <Panel icon="shield" title="AI rà soát" badge={<Badge>{drafting ? "Đang chờ" : "Không có"}</Badge>}>
        <p className="text-[13px] text-slate-500">{drafting ? "Kết quả rà soát hiện ở đây khi soạn xong." : "Hợp đồng này không có kết quả rà soát."}</p>
      </Panel>
    );
  }
  const risk = RISK[review.riskLevel] ?? RISK.LOW;
  return (
    <Panel icon="shield" title="AI rà soát" badge={<Badge tone={risk.tone}>{risk.label}</Badge>}>
      <div aria-hidden className="grid grid-cols-3 gap-1.5">
        {[1, 2, 3].map((n) => (
          <span key={n} className={`h-2 rounded-full ${n <= risk.bars ? risk.bar : "bg-slate-200"}`} />
        ))}
      </div>
      {!review.aiUsed && <p className="text-xs text-slate-500">AI không khả dụng, chỉ kiểm tra bằng quy tắc.</p>}
      <ul className="space-y-1.5 text-[13px] leading-snug text-slate-800">
        {review.notes.map((note, i) => (
          <li key={i} className="flex gap-2">
            <Icon name={risk.tone === "green" ? "check" : "alert"} className={`mt-0.5 h-4 w-4 shrink-0 ${risk.tone === "green" ? "text-emerald-700" : risk.tone === "red" ? "text-rose-700" : "text-amber-700"}`} />
            <span className="min-w-0">{note}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ---- Chữ ký ----

export function SignaturePanel({ contract: c }: { contract: ContractDetail }) {
  const rows: [string, string][] = [
    ["Người ký", c.signerName ?? "–"],
    ["Lúc", c.signedAt ? formatDateTime(c.signedAt) : "–"],
    ["Địa chỉ IP", c.signedIp?.replace(/^::ffff:/, "") ?? "–"],
    ["Duyệt bởi", c.approvedBy ?? "–"],
  ];
  return (
    <Panel icon="sign" title="Chữ ký khách" badge={c.status === "CANCELLED" ? <Badge tone="red">Đã huỷ</Badge> : <Badge tone="green">Đã ký</Badge>}>
      {c.signature && (
        // Chữ ký là ảnh base64 do khách vẽ, không qua next/image
        // eslint-disable-next-line @next/next/no-img-element
        <img src={c.signature} alt="Chữ ký của khách" className="h-[72px] w-full rounded-xl border border-slate-200 bg-[#fff] object-contain p-1" />
      )}
      <dl className="space-y-1 text-[13px]">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="shrink-0 text-slate-500">{label}</dt>
            <dd className="min-w-0 text-right font-semibold text-slate-900 [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

// ---- Bản lưu trữ PDF ----

export function ArchivePanel({ contract, isManager, onChanged }: { contract: ContractDetail; isManager: boolean; onChanged: () => void }) {
  const archive = contract.archive;
  const [downloading, setDownloading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();

  // Tải bản lưu trữ bằng fetch kèm token rồi lưu blob (link thường không mang được header đăng nhập)
  async function download() {
    setDownloading(true);
    setError(null);
    setWarning(null);
    setMessage(null);
    try {
      const { blob, fileName, verified } = await downloadSignedFile(contract.id);
      if (!verified) {
        // Kết quả kiểm hash nằm ngay trong phản hồi tải, mới hơn lần poll gần nhất của trang: tin phản hồi này.
        setWarning("File vừa tải KHÔNG khớp mã băm lúc lưu: có thể đã bị sửa. Chỉ dùng để đối chiếu, không dùng làm bản đã ký.");
        onChanged();
        const ok = await ask({
          title: "File không khớp mã băm",
          description: "File có thể đã bị sửa sau khi ký. Chỉ dùng để đối chiếu, không dùng làm bản đã ký.",
          confirmLabel: "Vẫn tải về",
          tone: "red",
        });
        if (!ok) return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không tải được bản lưu.");
    } finally {
      setDownloading(false);
    }
  }

  // Quản lý lưu lại bản đã ký: lần đầu, hoặc phục hồi khi bản lưu mất / bị sửa (file lệch được giữ lại làm chứng cứ)
  async function saveAgain() {
    const broken = !!archive && !archive.verified;
    const ok = await ask(
      !archive
        ? { title: "Lưu bản đã ký thành PDF?", description: "Dựng file PDF từ dữ liệu hợp đồng và cất vào thư mục lưu trữ.", confirmLabel: "Lưu bản đã ký", icon: "archive" }
        : {
            title: "Phục hồi bản lưu?",
            description:
              archive.problem === "MODIFIED"
                ? "PDF được dựng lại từ dữ liệu hợp đồng. File bị lệch được giữ lại làm chứng cứ, và lịch sử khách ghi tên bạn cùng hai mã băm."
                : "Bản lưu đã mất. PDF được dựng lại từ dữ liệu hợp đồng, và lịch sử khách ghi tên bạn cùng lý do.",
            confirmLabel: "Phục hồi",
            tone: "red",
            icon: "archive",
          },
    );
    if (!ok) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const result = await retryContractArchive(contract.id);
      setMessage(
        !result.written
          ? "Bản lưu vẫn nguyên vẹn, không cần lưu lại."
          : broken
            ? "Đã phục hồi bản lưu. File cũ bị lệch (nếu còn) đã được giữ lại làm chứng cứ."
            : "Đã lưu bản đã ký.",
      );
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không lưu được bản đã ký.");
    } finally {
      setSaving(false);
    }
  }

  async function copyHash() {
    if (!archive) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(archive.sha256);
      setMessage("Đã sao chép mã băm.");
    } catch {
      setMessage(`Mã băm: ${archive.sha256}`);
    }
  }

  return (
    <Panel icon="archive" title="Bản lưu trữ" badge={<Badge tone={!archive ? "amber" : archive.verified ? "green" : "red"}>{!archive ? "Chưa lưu" : archive.verified ? "Khớp, chưa bị sửa" : "Không khớp"}</Badge>}>
      {!archive && !isManager && <p className="text-xs text-slate-500">Quản lý lưu lại được bản đã ký khi luồng tự động lưu lỗi.</p>}
      {archive && !archive.verified && (
        <p role="alert" className="rounded-xl bg-rose-50 p-2.5 text-[13px] font-medium text-rose-800">
          Bản lưu đã bị thay đổi hoặc mất
          <span className="mt-0.5 block text-xs font-normal">{archive.problem === "MISSING" ? "Không còn file trong thư mục lưu trữ." : "Mã băm của file hiện có khác mã đã lưu lúc ký."}</span>
        </p>
      )}
      {archive && (
        <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-1.5">
          <span title={`${archive.sha256}${archive.storedAt ? `\nLưu lúc ${formatDateTime(archive.storedAt)}` : ""}`} className="min-w-0 truncate font-mono text-xs text-slate-800">
            <span className="sr-only">Mã băm SHA-256: </span>
            {archive.sha256.slice(0, 10)}…{archive.sha256.slice(-8)}
          </span>
          <button type="button" onClick={() => void copyHash()} className="ml-auto min-h-11 shrink-0 text-xs font-semibold text-brand-700 hover:underline sm:min-h-7">
            Sao chép mã
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 empty:hidden">
        {archive && archive.problem !== "MISSING" && (
          <button type="button" disabled={downloading} onClick={() => void download()} className={`${rowActionClass()} flex-1`}>
            <Icon name="download" className="h-4 w-4" />
            {downloading ? "Đang tải..." : "Tải bản đã ký (PDF)"}
          </button>
        )}
        {isManager && !archive?.verified && (
          <button type="button" disabled={saving} onClick={() => void saveAgain()} className={`${rowActionClass()} flex-1`}>
            {saving ? "Đang lưu..." : "Lưu lại bản đã ký"}
          </button>
        )}
      </div>
      {message && <p role="status" className="text-xs text-emerald-700 [overflow-wrap:anywhere]">{message}</p>}
      {warning && <p role="alert" className="rounded-xl bg-rose-50 p-2.5 text-xs font-medium text-rose-800">{warning}</p>}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {dialog}
    </Panel>
  );
}
