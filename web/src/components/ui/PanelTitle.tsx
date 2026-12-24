import type { ReactNode } from "react";
import Icon, { type IconName } from "./Icon";

// Tiêu đề của một khối: icon, tên, phần phụ bên phải
export default function PanelTitle({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <Icon name={icon} className="h-[19px] w-[19px] shrink-0 text-brand-700" />
      <h2 className="whitespace-nowrap text-[15px] font-bold text-slate-900">{title}</h2>
      {children && <span className="ml-auto min-w-0">{children}</span>}
    </div>
  );
}
