import { cloneElement, isValidElement, type ReactNode } from "react";

// Class chung cho input, select, textarea. Điện thoại: chữ 16px để iPhone không tự phóng to khi chạm vào ô, cao 44px
export const INPUT =
  "w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 outline-none transition placeholder:text-slate-500 sm:min-h-10 sm:text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50";

// Gắn gợi ý hoặc lỗi vào ô nhập để trình đọc màn hình đọc cùng nhãn
export function describe(child: ReactNode, id: string, invalid = false): ReactNode {
  if (!isValidElement<{ "aria-describedby"?: string; "aria-invalid"?: boolean }>(child)) return child;
  const own = child.props["aria-describedby"];
  if (own?.split(" ").includes(id)) return child;
  return cloneElement(child, { "aria-describedby": own ? `${own} ${id}` : id, ...(invalid ? { "aria-invalid": true } : {}) });
}

interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}

// Nhãn + ô nhập + gợi ý nhỏ bên dưới
export default function Field({ id, label, hint, className = "", children }: FieldProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
        {label}
      </label>
      {hint ? describe(children, `${id}-hint`) : children}
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
