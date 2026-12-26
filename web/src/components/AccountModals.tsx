"use client";

import { useState } from "react";
import { ChoiceTiles, Modal, MODAL_INPUT, ModalField, ModalForm } from "@/components/ui";
import { createUser, updateUserRouting, type UserAccount, type UserRoutingInfo } from "@/lib/api";
import type { Role } from "@/lib/auth";
import { MIN_PASSWORD_LENGTH } from "@/app/admin/tai-khoan/PasswordModals";

interface NewUser {
  email: string;
  name: string;
  password: string;
  role: Role;
}

const EMPTY: NewUser = { email: "", name: "", password: "", role: "SALE" };

export function AddUserModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (u: NewUser) => void }) {
  return (
    <Modal open={open} onClose={onClose} width={560} icon="userPlus" title="Thêm nhân sự" description="Tài khoản đăng nhập khu quản trị.">
      <AddUserForm onClose={onClose} onCreated={onCreated} />
    </Modal>
  );
}

function AddUserForm({ onClose, onCreated }: { onClose: () => void; onCreated: (u: NewUser) => void }) {
  const [form, setForm] = useState<NewUser>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!form.name.trim()) return setError("Họ tên không được để trống.");
    if (!form.email.trim() || !form.email.includes("@")) return setError("Email không hợp lệ.");
    if (form.password.length < MIN_PASSWORD_LENGTH) return setError(`Mật khẩu phải từ ${MIN_PASSWORD_LENGTH} ký tự trở lên.`);
    setSaving(true);
    setError(null);
    try {
      await createUser(form);
      onCreated(form);
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không thể tạo tài khoản.");
      setSaving(false);
    }
  }

  return (
    <ModalForm noValidate onSubmit={() => void save()} submitLabel="Tạo tài khoản" busyLabel="Đang tạo…" busy={saving} dirty={form !== EMPTY} error={error}>
      <ModalField id="u-name" label="Họ và tên" required icon="user">
        <input id="u-name" autoComplete="off" className={MODAL_INPUT} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Trần Văn Nam" />
      </ModalField>
      <ModalField id="u-email" label="Email đăng nhập" required icon="mail">
        <input id="u-email" type="email" autoComplete="off" className={MODAL_INPUT} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="namtran@example.com" />
      </ModalField>
      <ModalField id="u-password" label="Mật khẩu khởi tạo" required icon="lock" hint={`Từ ${MIN_PASSWORD_LENGTH} ký tự trở lên.`}>
        <input id="u-password" type="password" autoComplete="new-password" className={MODAL_INPUT} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
      </ModalField>
      <ChoiceTiles
        name="u-role"
        legend="Vai trò"
        required
        columns="sm:grid-cols-2"
        value={form.role}
        onChange={(role) => setForm({ ...form, role })}
        options={[
          { value: "SALE", label: "Nhân viên sale", description: "Chăm khách, xem lịch, tạo hợp đồng", icon: "user" },
          { value: "MANAGER", label: "Quản lý", description: "Duyệt hợp đồng, xem báo cáo, quản lý nhà", icon: "shield" },
        ]}
      />
    </ModalForm>
  );
}

export function RoutingModal({ user, onClose, onUpdated }: { user: UserAccount | null; onClose: () => void; onUpdated: (u: UserRoutingInfo) => void }) {
  // Giữ người vừa mở để nội dung không đổi trong lúc popup đang đóng
  const [last, setLast] = useState(user);
  if (user && user !== last) setLast(user);
  return (
    <Modal open={user !== null} onClose={onClose} width={500} icon="users" title="Cấu hình nhận khách" description={last?.name}>
      {last && <RoutingForm user={last} onClose={onClose} onUpdated={onUpdated} />}
    </Modal>
  );
}

function RoutingForm({ user, onClose, onUpdated }: { user: UserAccount; onClose: () => void; onUpdated: (u: UserRoutingInfo) => void }) {
  const [accepting, setAccepting] = useState(user.acceptingLeads);
  const [telegram, setTelegram] = useState(user.telegramChatId ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      onUpdated(await updateUserRouting(user.id, { acceptingLeads: accepting, telegramChatId: telegram.trim() || null }));
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không lưu được cấu hình");
      setSaving(false);
    }
  }

  return (
    <ModalForm onSubmit={() => void save()} submitLabel="Lưu cấu hình" busy={saving} dirty={accepting !== user.acceptingLeads || telegram !== (user.telegramChatId ?? "")} error={error}>
      {user.role === "SALE" && (
        <label className="adm-tile !px-4 !py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{accepting ? "Đang nhận khách" : "Tạm ngừng nhận khách"}</span>
            <span className="mt-0.5 block text-xs font-normal text-slate-500">Tạm ngừng chỉ bỏ qua lượt chia mới; khách đang phụ trách vẫn giữ nguyên.</span>
          </span>
          <input type="checkbox" role="switch" checked={accepting} onChange={(e) => setAccepting(e.target.checked)} className="peer sr-only" />
          <span aria-hidden className="relative h-7 w-12 shrink-0 rounded-full bg-slate-300 transition after:absolute after:left-[3px] after:top-[3px] after:h-[22px] after:w-[22px] after:rounded-full after:bg-[#fff] after:transition after:duration-300 after:content-[''] peer-checked:bg-[#059669] peer-checked:after:translate-x-5" />
        </label>
      )}
      <ModalField id="r-telegram" label="Telegram cá nhân" optional icon="send" hint="Mã số Telegram, chỉ gồm chữ số.">
        <input id="r-telegram" value={telegram} onChange={(e) => setTelegram(e.target.value)} className={MODAL_INPUT} inputMode="numeric" pattern="[1-9][0-9]{0,19}" maxLength={20} autoComplete="off" />
      </ModalField>
    </ModalForm>
  );
}
