import PropertyImage from "@/components/PropertyImage";
import { Badge, Icon, Money, type BadgeTone, type IconName } from "@/components/ui";
import { PROPERTY_STATUS_LABELS, VIEWING_STATUS_LABELS, type LeadDetail, type PropertyStatus } from "@/lib/api";
import { splitMoney } from "@/lib/overview";
import { bedroomsLabel, formatNumber, FURNISHING_LABELS, LEGAL_LABELS } from "@/lib/property";
import { formatTime } from "@/lib/time";

const TONES: Record<PropertyStatus, BadgeTone> = { AVAILABLE: "green", RESERVED: "amber", SOLD: "purple", HIDDEN: "neutral" };

function money(value: number): string {
  const m = splitMoney(value);
  return `${m.value.toLocaleString("vi-VN", { maximumFractionDigits: m.decimals })} ${m.unit}`;
}

// Ô lịch: tháng, ngày, giờ xem và tình trạng buổi xem
function Viewing({ lead }: { lead: LeadDetail }) {
  const viewing = lead.viewing;
  if (!viewing) return <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-500">Khách chưa có lịch xem.</div>;
  const date = new Date(viewing.viewingTime);
  const part = (options: Intl.DateTimeFormatOptions) => date.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", ...options });
  const state =
    viewing.status === "NEW"
      ? lead.status === "NEW"
        ? "Chờ duyệt lịch"
        : lead.status === "CONFIRMED"
          ? "Đã chốt, chờ khách đến"
          : VIEWING_STATUS_LABELS[viewing.status]
      : (VIEWING_STATUS_LABELS[viewing.status] ?? viewing.status);
  return (
    <div className="flex items-center gap-3.5 rounded-2xl bg-slate-50 px-3.5 py-2.5">
      <div aria-hidden className="w-[52px] shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-center">
        <span className="block bg-[#dc2626] text-[11px] font-semibold text-white">Th {date.toLocaleDateString("en-US", { timeZone: "Asia/Ho_Chi_Minh", month: "numeric" })}</span>
        <b className="block text-xl leading-8 text-slate-900">{part({ day: "numeric" })}</b>
      </div>
      <div className="min-w-0">
        <p className="text-lg font-bold leading-tight text-slate-900">
          {formatTime(viewing.viewingTime)}, {part({ weekday: "long" }).toLowerCase()}
        </p>
        <p className="text-xs text-slate-500">
          <span className="sr-only">Ngày {part({ day: "2-digit", month: "2-digit", year: "numeric" })}, </span>
          {state}
        </p>
      </div>
    </div>
  );
}

// Ngân sách khách so với giá căn
function Budget({ budget, price }: { budget: number | null; price: number }) {
  const top = Math.max(budget ?? 0, price) || 1;
  const bar = (value: number, tone: string) => (
    <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-100">
      <span className={`ld-bar block h-full rounded-full ${tone}`} style={{ width: `${(value / top) * 100}%` }} />
    </div>
  );
  const diff = budget === null ? 0 : budget - price;
  return (
    <div className="space-y-2.5">
      {budget !== null && (
        <div>
          <p className="flex items-baseline justify-between gap-2 text-xs text-slate-500">
            Ngân sách của khách <Money value={budget} />
          </p>
          {bar(budget, "bg-blue-600")}
        </div>
      )}
      <div>
        <p className="flex items-baseline justify-between gap-2 text-xs text-slate-500">
          Giá căn này <Money value={price} />
        </p>
        {bar(price, "bg-emerald-500")}
      </div>
      {budget !== null && (
        <p className={`flex items-center gap-1.5 text-[13px] font-semibold ${diff >= 0 ? "text-emerald-700" : "text-amber-700"}`}>
          <Icon name={diff >= 0 ? "check" : "alert"} className="h-4 w-4" />
          {diff >= 0 ? (diff === 0 ? "Vừa đủ ngân sách" : `Đủ mua, còn dư ${money(diff)}`) : `Thiếu ${money(-diff)}`}
        </p>
      )}
    </div>
  );
}

export default function PropertyPanel({ lead }: { lead: LeadDetail }) {
  const p = lead.property;
  if (!p) {
    return (
      <section className="adm-panel ld-house flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
        <Icon name="home" className="h-9 w-9 text-slate-400" />
        <p className="font-semibold text-slate-900">Khách chưa chọn căn nhà</p>
        <p className="text-sm text-slate-500">Ghi nhu cầu khi gọi khách rồi hẹn lịch xem.</p>
      </section>
    );
  }
  const status = p.status as PropertyStatus;
  const rooms = bedroomsLabel(p);
  const facts: [IconName, string | null][] = [
    ["area", `${formatNumber(p.area)} m²`],
    ["bed", rooms === null ? null : `${rooms === "Studio" ? "Studio" : `${rooms} phòng ngủ`}${p.bathrooms != null ? `, ${p.bathrooms} WC` : ""}`],
    ["shield", p.legalStatus ? (LEGAL_LABELS[p.legalStatus] ?? p.legalStatus) : null],
    ["home", p.furnishing ? (FURNISHING_LABELS[p.furnishing] ?? p.furnishing) : null],
  ];
  return (
    <section aria-label="Căn nhà và lịch xem" className="adm-panel ld-house">
      <div className="ld-house-in">
        <div className="ld-pic group">
          <PropertyImage property={p} showType={false} className="!absolute inset-0 h-full w-full" />
          <span className="absolute left-3.5 top-3.5 z-10">
            <Badge tone={TONES[status] ?? "neutral"} className="shadow-sm">{PROPERTY_STATUS_LABELS[status] ?? status}</Badge>
          </span>
          <div className="ld-caption">
            <h2 className="text-lg font-bold leading-snug text-white">{p.name}</h2>
            <p className="mt-0.5 flex items-center gap-1 text-[13px] text-white">
              <Icon name="pin" className="h-4 w-4 shrink-0" />
              <span className="min-w-0">{p.address}</span>
            </p>
          </div>
        </div>
        <div className="flex min-w-0 flex-col justify-between gap-3 p-4">
          <Viewing lead={lead} />
          <ul className="grid grid-cols-2 gap-2">
            {facts
              .filter((f): f is [IconName, string] => f[1] !== null)
              .map(([icon, text]) => (
                <li key={icon} className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-2 text-[13px] font-semibold text-slate-800">
                  <Icon name={icon} className="h-[18px] w-[18px] shrink-0 text-brand-700" />
                  <span className="min-w-0">{text}</span>
                </li>
              ))}
          </ul>
          <Budget budget={lead.budget === null ? null : Number(lead.budget)} price={Number(p.price)} />
        </div>
      </div>
    </section>
  );
}
