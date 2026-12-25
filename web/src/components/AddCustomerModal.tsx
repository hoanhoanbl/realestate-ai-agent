"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import PropertyImage from "@/components/PropertyImage";
import { Alert, ChoiceTiles, Icon, Modal, MODAL_INPUT, ModalField, ModalForm, type IconName } from "@/components/ui";
import {
  ApiError,
  createLead,
  getAssignees,
  getProperties,
  lookupLeadByPhone,
  type AssigneeOption,
  type CreateLeadInput,
  type LeadLookup,
  type Property,
} from "@/lib/api";
import { useSession } from "@/lib/auth";
import { MANUAL_SOURCES, manualSourceLabel, normalizePhoneInput, type ManualSource } from "@/lib/customer";
import { formatBillion, formatNumber, normalizeText } from "@/lib/property";
import LeadStatusBadge from "@/components/LeadStatusBadge";

// Popup nhân viên thêm khách ngoài hệ thống (FE-37). Quy tắc: docs/nghiep-vu/00-tiep-nhan.md mục 1.1 và 2.

const SOURCE_ICONS: Partial<Record<ManualSource, IconName>> = {
  hotline: "phone",
  property_sign: "sign",
  walk_in: "building",
  personal_zalo: "chat",
  referral: "users",
  other: "dots",
};

// Mức hay gặp, bấm để điền nhanh ô ngân sách
const QUICK_BUDGETS = [2, 3, 5, 8];

type Field = "source" | "phone" | "name" | "email" | "budget" | "owner";
type Errors = Partial<Record<Field, string>>;
// Thứ tự ô trên màn hình: dùng để đưa con trỏ tới ô sai đầu tiên
const FIELD_ORDER: Field[] = ["source", "phone", "name", "email", "budget", "owner"];

interface Values {
  source: ManualSource | "";
  phone: string;
  name: string;
  email: string;
  budget: string;
  note: string;
  // null = chưa chọn tay, dùng mặc định (người đang nhập nếu đang nhận khách)
  owner: string | null;
  propertyIds: number[];
}

type Lookup =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "free" }
  | { state: "duplicate"; lead: LeadLookup };

function validate(v: Values & { owner: string }): Errors {
  const e: Errors = {};
  if (!v.source) e.source = "Chọn khách đến từ đâu.";
  if (!v.phone.trim()) e.phone = "Nhập số điện thoại của khách.";
  else if (!normalizePhoneInput(v.phone.trim())) e.phone = "Nhập số điện thoại 8–15 chữ số, ví dụ 0905 123 456.";
  if (!v.name.trim()) e.name = "Nhập họ tên khách.";
  if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) e.email = "Email chưa đúng, ví dụ ten@gmail.com.";
  if (v.budget.trim()) {
    const n = Number(v.budget);
    if (!Number.isInteger(n) || n < 0) e.budget = "Ngân sách là số nguyên đồng, ví dụ 3000000000.";
  }
  if (!v.owner) e.owner = "Chọn người phụ trách.";
  return e;
}

const EMPTY: Values = {
  source: "",
  phone: "",
  name: "",
  email: "",
  budget: "",
  note: "",
  owner: null,
  propertyIds: [],
};

// onHandedOff: sale vừa nhập khách cho người khác phụ trách nên không mở được hồ sơ đó
export default function AddCustomerModal({ open, onClose, onHandedOff }: { open: boolean; onClose: () => void; onHandedOff: (message: string) => void }) {
  return (
    <Modal open={open} onClose={onClose} width={1000} icon="userPlus" title="Thêm khách" description="Khách gọi hotline, đến văn phòng, hỏi qua Zalo cá nhân, được giới thiệu hoặc thấy biển treo.">
      <AddCustomerForm onHandedOff={onHandedOff} />
    </Modal>
  );
}

function AddCustomerForm({ onHandedOff }: { onHandedOff: (message: string) => void }) {
  const router = useRouter();
  const session = useSession();
  const me = session?.user;

  const [values, setValues] = useState<Values>(EMPTY);
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const [assignees, setAssignees] = useState<AssigneeOption[] | null>(null);
  const [properties, setProperties] = useState<Property[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [propertyQuery, setPropertyQuery] = useState("");

  const showError = (f: Field) => (touched[f] || submitted ? errors[f] : undefined);
  const dirty = useMemo(
    () =>
      Boolean(
        values.source || values.phone || values.name || values.email || values.budget || values.note || values.propertyIds.length,
      ),
    [values],
  );

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }
  const blur = (f: Field) => () => setTouched((t) => ({ ...t, [f]: true }));

  // Danh sách người phụ trách và danh sách căn
  useEffect(() => {
    let cancelled = false;
    Promise.all([getAssignees(), getProperties()])
      .then(([a, p]) => {
        if (cancelled) return;
        setAssignees(a);
        setProperties(p);
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "Không tải được danh sách nhân viên và căn nhà.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Người phụ trách: người nhập nếu đang nhận khách (hoặc là quản lý), không thì để trống bắt buộc chọn
  const ownerOptions = useMemo(() => {
    if (!assignees) return [];
    const list = assignees.filter((u) => u.active && (u.acceptingLeads || u.role === "MANAGER"));
    return me ? [...list.filter((u) => u.id === me.id), ...list.filter((u) => u.id !== me.id)] : list;
  }, [assignees, me]);

  const defaultOwner = me && ownerOptions.some((u) => u.id === me.id) ? String(me.id) : "";
  const owner = values.owner ?? defaultOwner;
  const errors = validate({ ...values, owner });

  // Tra trùng số điện thoại khi số đã đủ dạng, chờ 400 ms sau lần gõ cuối
  const normalizedPhone = normalizePhoneInput(values.phone.trim());
  useEffect(() => {
    if (!normalizedPhone) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLookup({ state: "idle" });
      return;
    }
    setLookup({ state: "checking" });
    let cancelled = false;
    const timer = window.setTimeout(() => {
      lookupLeadByPhone(values.phone.trim())
        .then((lead) => {
          if (!cancelled) setLookup(lead ? { state: "duplicate", lead } : { state: "free" });
        })
        .catch(() => {
          // Lỗi tra cứu thì để máy chủ quyết định lúc lưu
          if (!cancelled) setLookup({ state: "idle" });
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // chỉ chạy lại khi số chuẩn hoá đổi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalizedPhone]);

  // Báo trước khi đóng tab hoặc tải lại trang lúc đã gõ dữ liệu
  useEffect(() => {
    if (!dirty || saved) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty, saved]);

  const visibleProperties = useMemo(() => {
    const q = normalizeText(propertyQuery.trim());
    return (properties ?? []).filter((p) => !q || normalizeText(`${p.name} ${p.address}`).includes(q));
  }, [properties, propertyQuery]);
  function toggleProperty(id: number) {
    set("propertyIds", values.propertyIds.includes(id) ? values.propertyIds.filter((x) => x !== id) : [...values.propertyIds, id]);
  }

  function focusFirstInvalid(errs: Errors) {
    const first = FIELD_ORDER.find((f) => errs[f]);
    if (!first) return;
    const el = document.getElementById(first === "source" ? `source-${MANUAL_SOURCES[0]}` : `field-${first}`);
    el?.focus();
  }

  async function submit() {
    if (saving || saved) return;
    setServerError(null);
    setSubmitted(true);
    const errs = validate({ ...values, owner });
    if (Object.keys(errs).length > 0) {
      focusFirstInvalid(errs);
      return;
    }
    if (lookup.state === "duplicate" || lookup.state === "checking") return;

    // Chỉ gửi các ô đã điền
    const input: CreateLeadInput = {
      name: values.name.trim(),
      phone: values.phone.trim(),
      source: values.source,
      assignedUserId: Number(owner),
    };
    if (values.email.trim()) input.email = values.email.trim();
    if (values.budget.trim()) input.budget = Number(values.budget);
    if (values.note.trim()) input.note = values.note.trim();
    if (values.propertyIds.length) input.interestedPropertyIds = values.propertyIds;

    setSaving(true);
    try {
      const result = await createLead(input);
      setSaved(true);
      if (me?.role === "MANAGER" || result.lead.assignedUserId === me?.id) {
        router.push(`/admin/leads/${result.lead.id}`);
      } else {
        const name = ownerOptions.find((u) => u.id === result.lead.assignedUserId)?.name ?? "người khác";
        onHandedOff(`Đã lưu khách ${result.lead.name} và giao cho ${name} phụ trách.`);
      }
    } catch (e: unknown) {
      setSaving(false);
      if (e instanceof ApiError && e.status === 409) {
        // Có người vừa lưu cùng số: tra lại để hiện link tới hồ sơ đó, giữ nguyên dữ liệu đã nhập
        setServerError(e.message);
        try {
          const lead = await lookupLeadByPhone(values.phone.trim());
          if (lead) setLookup({ state: "duplicate", lead });
        } catch {
          // giữ thông báo của máy chủ
        }
        return;
      }
      setServerError(e instanceof Error ? e.message : "Không lưu được khách. Thử lại sau ít phút.");
    }
  }

  const duplicate = lookup.state === "duplicate" ? lookup.lead : null;
  const blocked = saving || saved || lookup.state === "checking" || duplicate !== null;
  const describe = (f: Field, extra?: string) => [showError(f) ? `field-${f}-error` : "", extra ?? ""].filter(Boolean).join(" ") || undefined;

  // Dòng dưới chân popup: nói rõ còn thiếu gì thay vì chỉ khoá nút
  const missing = [
    !values.source && "nguồn khách",
    !normalizedPhone && "số điện thoại",
    !values.name.trim() && "họ tên",
    assignees !== null && !owner && "người phụ trách",
  ].filter(Boolean);
  const status = duplicate ? (
    "Chưa lưu được vì số này đã có hồ sơ."
  ) : missing.length > 0 ? (
    `Còn thiếu: ${missing.join(", ")}.`
  ) : (
    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
      <Icon name="check" className="h-4 w-4" /> Đủ thông tin, lưu được rồi
    </span>
  );

  return (
    <ModalForm
      noValidate
      onSubmit={() => void submit()}
      submitLabel={saved ? "Đã lưu" : "Lưu khách"}
      busy={saving || saved}
      disabled={blocked}
      dirty={dirty && !saved}
      status={status}
      error={serverError}
      bodyClassName="grid md:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]"
    >
      <div className="min-w-0 space-y-4 p-4 sm:p-5">
        {loadError && <Alert tone="error">{loadError}</Alert>}
        <ChoiceTiles
          name="source"
          legend="Khách đến từ đâu"
          required
          options={MANUAL_SOURCES.map((s) => ({ value: s, label: manualSourceLabel(s), icon: SOURCE_ICONS[s] }))}
          value={values.source}
          onChange={(v) => set("source", v)}
          error={showError("source")}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <ModalField id="field-phone" label="Số điện thoại" required icon="phone" error={showError("phone")}>
            <input
              id="field-phone"
              data-autofocus
              type="tel"
              inputMode="tel"
              autoComplete="off"
              className={`${MODAL_INPUT} ${duplicate ? "!border-amber-500" : lookup.state === "free" ? "!border-emerald-500" : ""}`}
              value={values.phone}
              onChange={(e) => set("phone", e.target.value)}
              onBlur={blur("phone")}
              placeholder="0905 123 456"
              aria-required
              aria-invalid={showError("phone") ? true : undefined}
              aria-describedby={describe("phone", "phone-status")}
            />
          </ModalField>
          <ModalField id="field-name" label="Họ tên" required icon="user" error={showError("name")}>
            <input
              id="field-name"
              type="text"
              autoComplete="off"
              className={MODAL_INPUT}
              value={values.name}
              onChange={(e) => set("name", e.target.value)}
              onBlur={blur("name")}
              placeholder="Trần Thị Bình"
              aria-required
              aria-invalid={showError("name") ? true : undefined}
              aria-describedby={describe("name")}
            />
          </ModalField>
        </div>

        {/* Một vùng thông báo cho tra trùng, để trình đọc màn hình đọc kết quả mà không đổi con trỏ */}
        <div id="phone-status" role="status" aria-live="polite" className="!mt-2 empty:hidden">
          {lookup.state === "checking" && <p className="text-xs text-slate-500">Đang kiểm tra số…</p>}
          {lookup.state === "free" && (
            <p className="flex items-center gap-1 text-xs font-semibold text-emerald-700">
              <Icon name="check" className="h-3.5 w-3.5" /> Số mới, chưa có trong hệ thống
            </p>
          )}
          {duplicate && (
            <div className="animate-fade-up flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-amber-100 px-3 py-2.5 text-[13px] text-amber-800">
              <Icon name="alert" className="h-5 w-5 shrink-0" />
              <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {duplicate.name ? <>Số này đã có: <b>{duplicate.name}</b> (#{duplicate.id})</> : <>Số này đã có hồ sơ (#{duplicate.id})</>}, {duplicate.assignedUserName ? `đang do ${duplicate.assignedUserName} phụ trách` : "chưa có người phụ trách"}.
              </p>
              {duplicate.status && <LeadStatusBadge status={duplicate.status} short />}
              {duplicate.canOpen && (
                <Link href={`/admin/leads/${duplicate.id}`} className="inline-flex min-h-11 items-center font-bold underline sm:min-h-7">
                  Mở hồ sơ
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <ModalField id="field-email" label="Email" optional icon="mail" error={showError("email")}>
            <input
              id="field-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              className={MODAL_INPUT}
              value={values.email}
              onChange={(e) => set("email", e.target.value)}
              onBlur={blur("email")}
              placeholder="binh@gmail.com"
              aria-invalid={showError("email") ? true : undefined}
              aria-describedby={describe("email")}
            />
          </ModalField>
          <div className="min-w-0">
            <ModalField id="field-budget" label={values.budget && !errors.budget ? `Ngân sách, ${formatBillion(values.budget)}` : "Ngân sách, đồng"} icon="wallet" error={showError("budget")}>
              <input
                id="field-budget"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                className={MODAL_INPUT}
                value={/^\d+$/.test(values.budget) ? Number(values.budget).toLocaleString("vi-VN") : values.budget}
                onChange={(e) => set("budget", e.target.value.replace(/[.,\s]/g, ""))}
                onBlur={blur("budget")}
                placeholder="Bỏ trống nếu khách chưa nói"
                aria-invalid={showError("budget") ? true : undefined}
                aria-describedby={describe("budget")}
              />
            </ModalField>
            <div role="group" aria-label="Điền nhanh ngân sách" className="mt-1.5 flex gap-1.5">
              {QUICK_BUDGETS.map((n) => (
                <button key={n} type="button" onClick={() => set("budget", String(n * 1_000_000_000))} className="min-h-11 flex-1 rounded-lg bg-slate-100 text-xs font-semibold text-slate-700 transition hover:bg-brand-100 sm:min-h-7">
                  {n} tỷ
                </button>
              ))}
            </div>
          </div>
        </div>

        <ModalField id="field-owner" label="Người phụ trách" required icon="users" error={showError("owner")} hint="Chỉ hiện người đang nhận khách và quản lý.">
          <select
            id="field-owner"
            className={MODAL_INPUT}
            value={owner}
            onChange={(e) => set("owner", e.target.value)}
            onBlur={blur("owner")}
            disabled={!assignees}
            aria-invalid={showError("owner") ? true : undefined}
            aria-describedby={describe("owner", "field-owner-hint")}
          >
            <option value="">{assignees ? "Chọn người phụ trách" : "Đang tải…"}</option>
            {ownerOptions.map((u) => (
              <option key={u.id} value={u.id}>
                {me && u.id === me.id ? `Tôi (${u.name})` : u.name}
                {u.role === "MANAGER" && !/quản lý/i.test(u.name) ? " · Quản lý" : ""}
              </option>
            ))}
          </select>
        </ModalField>
      </div>

      <div className="flex min-w-0 flex-col gap-4 border-t border-slate-200 bg-slate-50 p-4 sm:p-5 md:border-l md:border-t-0">
        <div className="flex min-h-0 flex-1 flex-col">
          <ModalField
            id="property-search"
            label={values.propertyIds.length > 0 ? `Căn quan tâm: đã chọn ${values.propertyIds.length}` : "Căn quan tâm (chọn được nhiều)"}
            icon="search"
          >
            <input
              id="property-search"
              type="search"
              autoComplete="off"
              className={MODAL_INPUT}
              value={propertyQuery}
              onChange={(e) => setPropertyQuery(e.target.value)}
              placeholder="Tìm theo tên căn, khu vực"
            />
          </ModalField>
          {/* Danh sách cuộn trong khung, không kéo popup dài theo số căn */}
          <div className="relative mt-2 min-h-64 flex-1">
          <div className="absolute inset-0 space-y-1.5 overflow-y-auto overscroll-contain pr-1" role="group" aria-label="Danh sách căn">
            {!properties && !loadError && <p className="p-3 text-sm text-slate-500">Đang tải danh sách căn…</p>}
            {properties && visibleProperties.length === 0 && <p className="p-3 text-sm text-slate-500">Không có căn nào khớp.</p>}
            {visibleProperties.map((p) => (
              <label key={p.id} className="adm-tile !p-1.5 !pr-3">
                <input type="checkbox" checked={values.propertyIds.includes(p.id)} onChange={() => toggleProperty(p.id)} className="peer sr-only" />
                <PropertyImage property={p} showType={false} className="h-11 w-[62px] shrink-0 rounded-[9px]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-slate-900">{p.name}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {formatBillion(p.price)} · {formatNumber(p.area)} m² · {p.address}
                  </span>
                </span>
                <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-lg border-2 border-slate-300 text-transparent transition peer-checked:border-[#2563eb] peer-checked:bg-[#2563eb] peer-checked:text-white">
                  <Icon name="check" className="h-3.5 w-3.5" />
                </span>
              </label>
            ))}
          </div>
          </div>
        </div>
        <ModalField id="field-note" label="Ghi chú cuộc gọi" optional>
          <textarea
            id="field-note"
            rows={3}
            autoComplete="off"
            className={MODAL_INPUT}
            value={values.note}
            onChange={(e) => set("note", e.target.value)}
            placeholder="Cần 2 phòng ngủ gần trường học, muốn xem cuối tuần"
          />
        </ModalField>
      </div>
    </ModalForm>
  );
}
