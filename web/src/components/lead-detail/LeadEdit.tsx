"use client";

import { useState } from "react";
import { Icon, Modal, MODAL_INPUT, ModalField, ModalForm } from "@/components/ui";
import { formatVnd, updateLeadInfo, type LeadDetail, type UpdateLeadInput } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { normalizePhoneInput } from "@/lib/customer";

// Sửa thông tin khách: người phụ trách hoặc quản lý; số điện thoại chỉ quản lý (backend kiểm lại)
export default function LeadEdit({ lead, onChanged }: { lead: LeadDetail; onChanged: () => void }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const manager = session?.user.role === "MANAGER";
  if (!manager && session?.user.id !== lead.assignedUserId) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-slate-200 py-1.5">
      <h2 className="text-sm font-bold text-slate-900">Hồ sơ khách</h2>
      <button
        type="button"
        onClick={() => {
          setNotice(null);
          setOpen(true);
        }}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold text-brand-700 hover:bg-brand-50 sm:min-h-9"
      >
        <Icon name="pencil" className="h-4 w-4" />
        Sửa thông tin khách
      </button>
      {notice && <p role="status" className="w-full pb-1 text-xs text-emerald-700">{notice}</p>}
      <Modal open={open} onClose={() => setOpen(false)} width={560} icon="pencil" title="Sửa thông tin khách" description="Thay đổi được ghi vào lịch sử khách.">
        <EditForm
          lead={lead}
          manager={manager}
          onSaved={(message) => {
            setOpen(false);
            setNotice(message);
            onChanged();
          }}
        />
      </Modal>
    </div>
  );
}

const digits = (v: string) => v.replace(/\D/g, "").slice(0, 15);
const grouped = (v: string) => (v ? Number(v).toLocaleString("vi-VN") : "");

type FieldErrors = Partial<Record<"name" | "phone" | "email", string>>;

function EditForm({ lead, manager, onSaved }: { lead: LeadDetail; manager: boolean; onSaved: (message: string) => void }) {
  // Trang tự tải lại mỗi 5 giây: so với giá trị lúc mở form, không ghi đè điều người khác vừa sửa
  const [start] = useState({
    name: lead.name,
    phone: lead.phone,
    email: lead.email ?? "",
    budget: lead.budget === null ? "" : String(Number(lead.budget)),
    needs: lead.needs ?? "",
  });
  const [form, setForm] = useState(start);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const changed: UpdateLeadInput = {};
  if (form.name.trim() !== start.name.trim()) changed.name = form.name.trim();
  if (manager && form.phone.trim() !== start.phone.trim()) changed.phone = form.phone.trim();
  if (form.email.trim() !== start.email.trim()) changed.email = form.email.trim() || null;
  if (form.budget !== start.budget) changed.budget = form.budget ? Number(form.budget) : null;
  if (form.needs.trim() !== start.needs.trim()) changed.needs = form.needs.trim() || null;
  const dirty = Object.keys(changed).length > 0;

  async function save() {
    const found: FieldErrors = {};
    if (changed.name === "") found.name = "Nhập họ tên khách.";
    if (changed.phone !== undefined && !normalizePhoneInput(changed.phone)) found.phone = "Nhập số điện thoại 8–15 chữ số, ví dụ 0905 123 456.";
    if (changed.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(changed.email)) found.email = "Email không đúng định dạng.";
    setErrors(found);
    setError(null);
    const first = (["name", "phone", "email"] as const).find((k) => found[k]);
    if (first) {
      document.getElementById(`lead-edit-${first}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      await updateLeadInfo(lead.id, changed);
      onSaved("Đã lưu thông tin khách.");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không lưu được thông tin khách.");
      setBusy(false);
    }
  }

  const aria = (key: keyof FieldErrors, hint = false) => ({
    id: `lead-edit-${key}`,
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `lead-edit-${key}-error` : hint ? `lead-edit-${key}-hint` : undefined,
  });

  return (
    <ModalForm submitLabel="Lưu thay đổi" busy={busy} disabled={!dirty} dirty={dirty} error={error} noValidate onSubmit={() => void save()}>
      <ModalField id="lead-edit-name" label="Họ tên" required error={errors.name}>
        <input {...aria("name")} maxLength={200} autoComplete="off" className={MODAL_INPUT} value={form.name} onChange={(e) => set("name", e.target.value)} />
      </ModalField>
      <div className="grid gap-4 sm:grid-cols-2">
        <ModalField id="lead-edit-phone" label="Số điện thoại" required={manager} error={errors.phone} hint={manager ? "Không được trùng khách khác." : "Chỉ quản lý đổi được."}>
          <input {...aria("phone", true)} type="tel" maxLength={40} autoComplete="off" disabled={!manager} className={MODAL_INPUT} value={form.phone} onChange={(e) => set("phone", e.target.value)} />
        </ModalField>
        <ModalField id="lead-edit-email" label="Email" optional error={errors.email} hint="Đổi email thì khách phải đồng ý nhận email chăm sóc lại.">
          <input {...aria("email", true)} type="email" maxLength={254} autoComplete="off" className={MODAL_INPUT} value={form.email} onChange={(e) => set("email", e.target.value)} />
        </ModalField>
      </div>
      <ModalField id="lead-edit-budget" label="Ngân sách (VND)" optional hint={form.budget ? formatVnd(Number(form.budget)) : undefined}>
        <input id="lead-edit-budget" inputMode="numeric" autoComplete="off" aria-describedby={form.budget ? "lead-edit-budget-hint" : undefined} className={MODAL_INPUT} value={grouped(form.budget)} onChange={(e) => set("budget", digits(e.target.value))} />
      </ModalField>
      <ModalField id="lead-edit-needs" label="Nhu cầu" optional>
        <textarea id="lead-edit-needs" rows={3} maxLength={5000} className={MODAL_INPUT} value={form.needs} onChange={(e) => set("needs", e.target.value)} />
      </ModalField>
    </ModalForm>
  );
}
