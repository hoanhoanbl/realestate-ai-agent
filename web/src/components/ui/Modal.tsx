"use client";

import { describe } from "@/components/ui/Field";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Icon, { type IconName } from "./Icon";

// Popup dùng chung của khu quản trị (docs/giao-dien-web.md mục 1c). Dùng thẻ <dialog> của trình duyệt: tự giữ con trỏ
// bên trong, Esc để đóng, trả con trỏ về nút vừa bấm. Màu và chuyển động nằm ở nhóm class .adm-modal trong globals.css.

export type ModalTone = "blue" | "red" | "green";

const EXIT_MS = 190;

interface Guard {
  busy: boolean;
  dirty: boolean;
}

const ModalContext = createContext<{ requestClose: () => void; guard: (g: Guard) => void }>({ requestClose: () => {}, guard: () => {} });

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  icon: IconName;
  tone?: ModalTone;
  // Bề ngang tối đa trên máy tính, px
  width?: number;
  // Hộp xác nhận nhỏ: không có thanh tiêu đề màu
  plain?: boolean;
  children: ReactNode;
}

// Nội dung chỉ được dựng khi popup mở, nên mỗi lần mở là form mới
export default function Modal(props: ModalProps) {
  const { open } = props;
  const [seen, setSeen] = useState(open);
  const [closing, setClosing] = useState(false);
  if (seen !== open) {
    setSeen(open);
    setClosing(!open);
  }
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => setClosing(false), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);

  if (!open && !closing) return null;
  return createPortal(<Frame {...props} closing={closing} />, document.body);
}

function Frame({ onClose, title, description, icon, tone = "blue", width = 520, plain = false, closing, children }: ModalProps & { closing: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const state = useRef<Guard>({ busy: false, dirty: false });
  const pressedOutside = useRef(false);
  const [discard, setDiscard] = useState(false);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    // Máy tính: con trỏ vào ô đầu tiên. Điện thoại: không, để bàn phím không che popup
    if (window.matchMedia("(hover: hover)").matches) {
      dialog.querySelector<HTMLElement>("[data-autofocus], .adm-modal-body :is(input, select, textarea):not(:disabled)")?.focus({ preventScroll: true });
    }
    return () => dialog.close();
  }, []);

  const guard = useCallback((g: Guard) => {
    state.current = g;
  }, []);
  // Đang lưu thì không đóng; đã nhập dở thì hỏi lại ngay trong popup
  const requestClose = useCallback(() => {
    if (state.current.busy) return;
    if (state.current.dirty) setDiscard(true);
    else onClose();
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="adm-modal"
      data-closing={closing || undefined}
      style={{ "--modal-width": `${width}px` } as CSSProperties}
      onCancel={(e) => {
        // Ô chọn tệp và ô ngày cũng bắn sự kiện này; chỉ nhận của chính popup
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (discard) setDiscard(false);
        else requestClose();
      }}
      onMouseDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Sự kiện React đi xuyên portal lên dòng bảng hoặc form bên ngoài: chặn tại đây
        e.stopPropagation();
        if (e.target === e.currentTarget && pressedOutside.current) requestClose();
      }}
      onSubmit={(e) => e.stopPropagation()}
    >
      <ModalContext.Provider value={{ requestClose, guard }}>
        {!plain && (
          <header className="adm-modal-head" data-tone={tone}>
            <span className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[14px] bg-white/20">
              <Icon name={icon} className="h-6 w-6" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-bold leading-tight">{title}</h2>
              {description && <p className="mt-0.5 text-[13px] [overflow-wrap:anywhere]">{description}</p>}
            </div>
            <button type="button" aria-label="Đóng" onClick={requestClose} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl outline-none transition hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white">
              <Icon name="close" />
            </button>
          </header>
        )}
        {children}
        {discard && (
          <div role="alertdialog" aria-label="Bỏ thông tin vừa nhập?" className="adm-modal-discard">
            <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-xl">
              <p className="text-base font-bold text-slate-900">Bỏ thông tin vừa nhập?</p>
              <p className="mt-1 text-sm text-slate-600">Những gì bạn vừa nhập sẽ mất.</p>
              <div className="mt-4 flex gap-2">
                <button type="button" autoFocus onClick={() => setDiscard(false)} className="adm-modal-btn flex-1">
                  Nhập tiếp
                </button>
                <button type="button" onClick={onClose} className="adm-modal-btn flex-1" data-tone="red">
                  Bỏ
                </button>
              </div>
            </div>
          </div>
        )}
      </ModalContext.Provider>
    </dialog>
  );
}

interface ModalFormProps {
  onSubmit: () => void;
  submitLabel: ReactNode;
  busyLabel?: string;
  busy?: boolean;
  // Đã nhập dở: đóng popup thì hỏi lại
  dirty?: boolean;
  disabled?: boolean;
  tone?: ModalTone;
  // Dòng chữ bên trái chân popup, ví dụ "Còn thiếu: họ tên"
  status?: ReactNode;
  error?: ReactNode;
  // Nút thêm đặt trước nút chính (ví dụ Quay lại, Tiếp theo)
  extra?: ReactNode;
  cancelLabel?: string;
  bodyClassName?: string;
  noValidate?: boolean;
  children: ReactNode;
}

// Thân cuộn được + chân popup luôn nhìn thấy
export function ModalForm({
  onSubmit,
  submitLabel,
  busyLabel = "Đang lưu…",
  busy = false,
  dirty = false,
  disabled = false,
  tone = "blue",
  status,
  error,
  extra,
  cancelLabel = "Huỷ",
  bodyClassName = "space-y-4 p-4 sm:p-5",
  noValidate = false,
  children,
}: ModalFormProps) {
  const { requestClose, guard } = useContext(ModalContext);
  useEffect(() => {
    guard({ busy, dirty });
  }, [guard, busy, dirty]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!busy && !disabled) onSubmit();
  }

  return (
    <form onSubmit={submit} noValidate={noValidate} className="flex min-h-0 flex-1 flex-col">
      <div className={`adm-modal-body ${bodyClassName}`}>{children}</div>
      {error && (
        <p role="alert" className="mx-4 mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700 ring-1 ring-red-200 sm:mx-5">
          {error}
        </p>
      )}
      <footer className="adm-modal-foot">
        {status && <div className="w-full text-[13px] text-slate-600 sm:mr-auto sm:w-auto">{status}</div>}
        <button type="button" onClick={requestClose} disabled={busy} className="adm-modal-btn">
          {cancelLabel}
        </button>
        {extra}
        <button type="submit" disabled={busy || disabled} className="adm-modal-btn" data-tone={tone}>
          {busy ? busyLabel : submitLabel}
        </button>
      </footer>
    </form>
  );
}

// ---- Hộp xác nhận, thay cho window.confirm ----

export interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  // Con số cần nhìn kỹ trước khi bấm (ví dụ tiền cọc)
  highlight?: string;
  note?: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: ModalTone;
  icon?: IconName;
}

const CONFIRM_ICON: Record<ModalTone, string> = {
  blue: "bg-blue-100 text-blue-700",
  red: "bg-rose-100 text-rose-700",
  green: "bg-emerald-100 text-emerald-700",
};

// const { ask, dialog } = useConfirm(); ... if (!(await ask({...}))) return; ... return <>{dialog}</>
export function useConfirm(): { ask: (options: ConfirmOptions) => Promise<boolean>; dialog: ReactNode } {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [open, setOpen] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ask = useCallback((next: ConfirmOptions) => {
    resolver.current?.(false);
    setOptions(next);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);
  const settle = useCallback((ok: boolean) => {
    setOpen(false);
    resolver.current?.(ok);
    resolver.current = null;
  }, []);
  const cancel = useCallback(() => settle(false), [settle]);

  const tone = options?.tone ?? "blue";
  const dialog = options && (
    <Modal open={open} onClose={cancel} title={options.title} icon={options.icon ?? "alert"} width={430} plain>
      <div className="adm-modal-body px-6 pb-5 pt-7 text-center">
        <span className={`inline-grid h-16 w-16 place-items-center rounded-[20px] ${CONFIRM_ICON[tone]}`}>
          <Icon name={options.icon ?? "alert"} className="h-8 w-8" />
        </span>
        <h2 className="mt-3.5 text-xl font-bold leading-snug text-slate-900">{options.title}</h2>
        {options.description && <div className="mt-1.5 text-sm text-slate-600 [overflow-wrap:anywhere]">{options.description}</div>}
        {options.highlight && <p className="mt-2.5 text-[28px] font-bold leading-tight tracking-tight text-slate-900">{options.highlight}</p>}
        {options.note && <p className="mt-3 rounded-xl bg-amber-100 px-3 py-2.5 text-[13px] font-medium text-amber-800">{options.note}</p>}
      </div>
      <footer className="adm-modal-foot">
        <button type="button" data-autofocus onClick={cancel} className="adm-modal-btn flex-1">
          {options.cancelLabel ?? "Để sau"}
        </button>
        <button type="button" onClick={() => settle(true)} className="adm-modal-btn flex-1" data-tone={tone}>
          {options.confirmLabel}
        </button>
      </footer>
    </Modal>
  );
  return { ask, dialog };
}

// ---- Các mảnh của form trong popup ----

export const MODAL_INPUT =
  "w-full min-h-11 rounded-xl border-[1.5px] border-slate-200 bg-white px-3.5 py-2 text-base font-medium text-slate-900 outline-none transition placeholder:font-normal placeholder:text-slate-500 hover:border-slate-300 focus:border-brand-500 focus:ring-4 focus:ring-brand-500/20 disabled:bg-slate-50 disabled:text-slate-500 sm:text-sm";

// Nhãn + ô nhập có icon + gợi ý hoặc lỗi
export function ModalField({
  id,
  label,
  required = false,
  optional = false,
  icon,
  hint,
  error,
  className = "",
  children,
}: {
  id: string;
  label: ReactNode;
  required?: boolean;
  optional?: boolean;
  icon?: IconName;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-semibold text-slate-900">
        {label}
        {required && <span aria-hidden className="text-red-600"> *</span>}
        {optional && <span className="font-normal text-slate-500"> (không bắt buộc)</span>}
      </label>
      <div className={icon ? "adm-modal-icon" : undefined}>
        {icon && <Icon name={icon} className="h-[18px] w-[18px]" />}
        {error ? describe(children, `${id}-error`, true) : hint ? describe(children, `${id}-hint`) : children}
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-xs font-medium text-red-700">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export interface Choice<V extends string> {
  value: V;
  label: string;
  description?: string;
  icon?: IconName;
  leading?: ReactNode;
  disabled?: boolean;
}

// Chọn một trong vài ô lớn. Bên trong là radio nên dùng được phím mũi tên và trình đọc màn hình
export function ChoiceTiles<V extends string>({
  name,
  legend,
  required = false,
  options,
  value,
  onChange,
  columns = "grid-cols-2 sm:grid-cols-3",
  error,
}: {
  name: string;
  legend: string;
  required?: boolean;
  options: Choice<V>[];
  value: V | "";
  onChange: (v: V) => void;
  columns?: string;
  error?: string;
}) {
  return (
    <fieldset className="min-w-0" aria-describedby={error ? `${name}-error` : undefined}>
      <legend className="mb-1.5 text-[13px] font-semibold text-slate-900">
        {legend}
        {required && <span aria-hidden className="text-red-600"> *</span>}
      </legend>
      <div className={`grid gap-2 ${columns}`}>
        {options.map((o) => (
          <label key={o.value} className="adm-tile">
            <input
              id={`${name}-${o.value}`}
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            {o.leading ?? (o.icon && <Icon name={o.icon} className="h-5 w-5 shrink-0" />)}
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold leading-snug">{o.label}</span>
              {o.description && <span className="mt-0.5 block text-xs font-normal text-slate-500">{o.description}</span>}
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p id={`${name}-error`} className="mt-1 text-xs font-medium text-red-700">
          {error}
        </p>
      )}
    </fieldset>
  );
}
