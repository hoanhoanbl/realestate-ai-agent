"use client";

import { useState } from "react";
import { Modal, MODAL_INPUT, ModalField, ModalForm } from "@/components/ui";
import { changeMyPassword, resetUserPassword, type UserAccount } from "@/lib/api";
import { saveSession } from "@/lib/auth";

// Khớp backend/src/users/password.ts (backend kiểm lại, gồm giới hạn 72 byte và mật khẩu đã lộ)
export const MIN_PASSWORD_LENGTH = 10;

function PasswordInput({ id, label, value, onChange, autoComplete, hint, error }: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
  hint?: string;
  error?: string;
}) {
  return (
    <ModalField id={id} label={label} required icon="lock" hint={hint} error={error}>
      <input
        id={id}
        type="password"
        autoComplete={autoComplete}
        className={MODAL_INPUT}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
      />
    </ModalField>
  );
}

// Mật khẩu mới nhập hai lần. current = null: quản lý đặt lại cho người khác, không cần mật khẩu cũ
function PasswordForm({ askCurrent, submitLabel, note, save }: {
  askCurrent: boolean;
  submitLabel: string;
  note: string;
  save: (next: string, current: string) => Promise<void>;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors = {
    current: askCurrent && !current ? "Hãy nhập mật khẩu hiện tại." : undefined,
    next: next.length < MIN_PASSWORD_LENGTH ? `Mật khẩu phải từ ${MIN_PASSWORD_LENGTH} ký tự trở lên.` : undefined,
    again: again !== next ? "Hai lần nhập không giống nhau." : undefined,
  };

  async function submit() {
    setTried(true);
    setError(null);
    if (errors.current || errors.next || errors.again) return;
    setBusy(true);
    try {
      await save(next, current);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Không đổi được mật khẩu.");
      setBusy(false);
    }
  }

  return (
    <ModalForm noValidate onSubmit={() => void submit()} submitLabel={submitLabel} busy={busy} dirty={Boolean(current || next || again)} error={error}>
      <p className="text-sm text-slate-600">{note}</p>
      {askCurrent && (
        <PasswordInput id="pw-current" label="Mật khẩu hiện tại" value={current} onChange={setCurrent} autoComplete="current-password" error={tried ? errors.current : undefined} />
      )}
      <PasswordInput id="pw-new" label="Mật khẩu mới" value={next} onChange={setNext} autoComplete="new-password" hint={`Từ ${MIN_PASSWORD_LENGTH} ký tự trở lên.`} error={tried ? errors.next : undefined} />
      <PasswordInput id="pw-again" label="Nhập lại mật khẩu mới" value={again} onChange={setAgain} autoComplete="new-password" error={tried ? errors.again : undefined} />
    </ModalForm>
  );
}

export function ChangePasswordModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  return (
    <Modal open={open} onClose={onClose} width={460} icon="lock" title="Đổi mật khẩu">
      <PasswordForm
        askCurrent
        submitLabel="Đổi mật khẩu"
        note="Các nơi khác đang đăng nhập tài khoản này sẽ bị đăng xuất."
        save={async (next, current) => {
          const result = await changeMyPassword(current, next);
          saveSession({ token: result.accessToken, user: result.user });
          onClose();
          onDone();
        }}
      />
    </Modal>
  );
}

export function ResetPasswordModal({ user, onClose, onDone }: { user: UserAccount | null; onClose: () => void; onDone: (u: UserAccount) => void }) {
  // Giữ người vừa mở để nội dung không đổi trong lúc popup đang đóng
  const [last, setLast] = useState(user);
  if (user && user !== last) setLast(user);
  return (
    <Modal open={user !== null} onClose={onClose} width={460} icon="lock" title="Đặt lại mật khẩu" description={last?.name}>
      {last && (
        <PasswordForm
          askCurrent={false}
          submitLabel="Đặt lại mật khẩu"
          note={`${last.name} sẽ bị đăng xuất ngay và phải đăng nhập bằng mật khẩu mới.`}
          save={async (next) => {
            await resetUserPassword(last.id, next);
            onClose();
            onDone(last);
          }}
        />
      )}
    </Modal>
  );
}
