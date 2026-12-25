"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChangePasswordModal } from "@/app/admin/tai-khoan/PasswordModals";
import { Alert, Icon, type IconName } from "@/components/ui";
import { applyAdminTheme, setAdminTheme, useAdminTheme } from "@/lib/adminTheme";
import { getFunnel } from "@/lib/api";
import { clearSession, loginPath, useSession, type Role } from "@/lib/auth";

interface NavLink {
  href: string;
  label: string;
  icon: IconName;
  exact?: boolean;
  roles?: Role[];
}

const GROUPS: { title: string; links: NavLink[] }[] = [
  {
    title: "Vận hành",
    links: [
      { href: "/admin", label: "Tổng quan", icon: "dashboard", exact: true },
      { href: "/admin/leads", label: "Khách hàng", icon: "users" },
      { href: "/admin/lich-xem", label: "Lịch xem", icon: "calendar" },
      { href: "/admin/theo-doi-phan-hoi", label: "Theo dõi phản hồi", icon: "chat" },
      { href: "/admin/hop-dong", label: "Hợp đồng", icon: "contract" },
    ],
  },
  {
    title: "Quản lý",
    links: [
      { href: "/admin/bao-cao", label: "Báo cáo", icon: "chart", roles: ["MANAGER"] },
      { href: "/admin/doi-sale", label: "Đội sale", icon: "team", roles: ["MANAGER"] },
      { href: "/admin/can-doi-soat", label: "Cần đối soát", icon: "shield", roles: ["MANAGER"] },
      { href: "/admin/nha", label: "Quản lý nhà", icon: "home", roles: ["MANAGER"] },
      { href: "/admin/tai-khoan", label: "Tài khoản", icon: "shield", roles: ["MANAGER", "SALE"] },
    ],
  },
];

const ROLE_LABEL: Record<Role, string> = { MANAGER: "Quản lý", SALE: "Nhân viên" };

function isActive(link: NavLink, pathname: string): boolean {
  return link.exact ? pathname === link.href : pathname === link.href || pathname.startsWith(`${link.href}/`);
}

// onDark: đặt trên menu dọc (luôn nền đậm ở cả hai chế độ)
function Brand({ onDark = false }: { onDark?: boolean }) {
  return (
    <Link href="/admin" className="flex min-h-11 items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white">
        <Icon name="home" className="h-5 w-5" />
      </span>
      <span className={`font-bold ${onDark ? "text-white" : "text-slate-900"}`}>RealEstate AI</span>
    </Link>
  );
}

// Menu dọc. Ô nền của mục đang mở là một khối riêng, trượt tới mục mới thay vì tắt ở mục cũ rồi bật ở mục mới
function SideNav({ groups, pathname, pending, onNavigate }: {
  groups: { title: string; links: NavLink[] }[];
  pathname: string;
  pending: number;
  onNavigate: () => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
      setPill(active ? { top: active.offsetTop, height: active.offsetHeight } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [pathname, groups.length]);

  return (
    <nav ref={navRef} aria-label="Menu quản trị" className="relative flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {pill && (
        <span
          aria-hidden
          className="absolute inset-x-3 top-0 rounded-xl bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] shadow-[0_10px_24px_-10px_#2563eb] transition-[transform,height] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{ transform: `translateY(${pill.top}px)`, height: pill.height }}
        />
      )}
      {groups.map((group) => (
        <div key={group.title}>
          <p className="px-3 text-xs font-semibold text-[#8c9cbb]">{group.title}</p>
          <ul className="mt-2 space-y-1">
            {group.links.map((link) => {
              const active = isActive(link, pathname);
              const count = link.href === "/admin/leads" ? pending : 0;
              return (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`group/nav relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium outline-none transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-amber-400 lg:min-h-0 ${
                      active ? "text-white" : "text-[#c3cfe4] hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <Icon
                      name={link.icon}
                      className="h-5 w-5 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover/nav:translate-x-0.5"
                    />
                    {link.label}
                    {count > 0 && (
                      <span className="ml-auto rounded-lg bg-amber-400 px-1.5 py-0.5 text-xs font-bold leading-none text-[#1c1203]">
                        {count > 99 ? "99+" : count}
                        <span className="sr-only"> khách chờ duyệt lịch</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

// Menu trượt trên điện thoại. <dialog> modal: con trỏ ở trong menu, Esc đóng, đóng xong trả con trỏ về nút mở
function MobileMenu({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
      dialog.close();
    };
  }, []);

  // Kéo rộng sang cỡ máy tính thì đóng hẳn, không để hộp thoại ẩn khoá cả trang
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1024px)");
    const onChange = () => wide.matches && onClose();
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-label="Menu"
      className="m-0 h-dvh max-h-none w-72 max-w-[85%] border-0 bg-[#0a1324] p-0 shadow-xl backdrop:bg-slate-900/40 lg:hidden"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // Bấm ra ngoài (vào lớp nền) thì đóng
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex h-full flex-col">{children}</div>
    </dialog>
  );
}

// Khung của khu quản trị: kiểm tra đăng nhập, menu dọc bên trái (điện thoại: menu trượt), thanh trên cùng
export default function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const session = useSession();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);
  // Tự bấm đăng xuất thì không nhớ trang đang xem cho người đăng nhập sau
  const loggingOut = useRef(false);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const theme = useAdminTheme();
  const isLogin = pathname === "/admin/login";
  // Trang in hợp đồng: không có menu, chỉ còn nội dung khổ A4
  const isPrint = pathname.endsWith("/in");

  useEffect(() => {
    if (isLogin) loggingOut.current = false;
    else if (session === null) router.replace(loggingOut.current ? "/admin/login" : loginPath(pathname + window.location.search));
  }, [session, isLogin, pathname, router]);

  // Trang đăng nhập và trang in hợp đồng luôn nền sáng; rời khu quản trị thì trả lại nền của trang khách
  const themed = Boolean(session) && !isLogin && !isPrint;
  useLayoutEffect(() => {
    applyAdminTheme(themed ? theme : null);
    return () => applyAdminTheme(null);
  }, [themed, theme]);

  // Số khách chờ duyệt trên menu: đọc lại mỗi khi chuyển trang; lỗi thì giữ số cũ, không làm phiền người dùng
  useEffect(() => {
    if (!themed) return;
    let cancelled = false;
    getFunnel()
      .then((f) => {
        if (!cancelled) setPending(f.byStatus.NEW ?? 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [themed, pathname]);

  useEffect(() => {
    if (!passwordChanged) return;
    const timer = window.setTimeout(() => setPasswordChanged(false), 6000);
    return () => window.clearTimeout(timer);
  }, [passwordChanged]);

  if (isLogin) return <main className="flex flex-1">{children}</main>;
  if (!session) return <p className="p-8 text-slate-500">Đang kiểm tra đăng nhập...</p>;
  if (isPrint) return <main className="flex-1 bg-slate-100 print:bg-white">{children}</main>;

  const role = session.user.role;
  const groups = GROUPS.map((g) => ({ ...g, links: g.links.filter((l) => !l.roles || l.roles.includes(role)) })).filter(
    (g) => g.links.length > 0,
  );
  const current = groups.flatMap((g) => g.links).find((l) => isActive(l, pathname));

  function logout() {
    loggingOut.current = true;
    setPasswordChanged(false);
    clearSession();
    router.replace("/admin/login");
  }

  const nav = <SideNav groups={groups} pathname={pathname} pending={pending} onNavigate={() => setDrawerOpen(false)} />;

  const userBox = (
    <div className="border-t border-white/10 p-3">
      <div className="flex items-center gap-3 rounded-lg px-2 py-2">
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
            role === "MANAGER" ? "bg-amber-400 text-[#1c1203]" : "bg-[#2563eb] text-white"
          }`}
        >
          {initials(session.user.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{session.user.name}</p>
          <p className="truncate text-xs text-[#9fb0cc]">{ROLE_LABEL[role]}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            setPasswordChanged(false);
            setChangingPassword(true);
          }}
          title="Đổi mật khẩu"
          aria-label="Đổi mật khẩu"
          className="rounded-lg p-2 text-[#c3cfe4] outline-none transition-colors duration-300 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <Icon name="lock" />
        </button>
        <button
          type="button"
          onClick={logout}
          title="Đăng xuất"
          aria-label="Đăng xuất"
          className="rounded-lg p-2 text-[#c3cfe4] outline-none transition-colors duration-300 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <Icon name="logout" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-full flex-1">
      <a href="#noi-dung" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-slate-900 focus:shadow-lg">
        Bỏ qua tới nội dung
      </a>
      {/* Máy tính: menu dọc cố định */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col bg-[#0a1324] lg:flex">
        <div className="flex h-16 items-center px-5">
          <Brand onDark />
        </div>
        {nav}
        {userBox}
      </aside>

      {/* Điện thoại: menu trượt từ trái */}
      {drawerOpen && (
        <MobileMenu onClose={closeDrawer}>
          <div className="flex h-16 shrink-0 items-center justify-between px-5">
            <Brand onDark />
            <button type="button" aria-label="Đóng menu" onClick={closeDrawer} className="flex h-11 w-11 items-center justify-center rounded-lg text-white hover:bg-white/10">
              <Icon name="close" />
            </button>
          </div>
          {nav}
          {userBox}
        </MobileMenu>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            aria-label="Mở menu"
            onClick={() => setDrawerOpen(true)}
            className="-ml-1 flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 lg:hidden"
          >
            <Icon name="menu" />
          </button>
          <div className="lg:hidden">
            <Brand />
          </div>
          <p className="hidden text-sm text-slate-500 lg:block">
            Quản trị <span className="mx-1 text-slate-300">/</span>
            <span className="font-medium text-slate-900">{current?.label ?? "Chi tiết"}</span>
          </p>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAdminTheme(theme === "dark" ? "light" : "dark")}
              aria-label={theme === "dark" ? "Chuyển sang nền sáng" : "Chuyển sang nền tối"}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-600 outline-none transition-colors duration-300 hover:bg-slate-100 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-brand-500 sm:min-h-9"
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} />
              <span className="hidden sm:inline">{theme === "dark" ? "Nền sáng" : "Nền tối"}</span>
            </button>
            <Link href="/" target="_blank" className="hidden items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 sm:inline-flex">
              Xem trang khách <Icon name="externalLink" className="h-4 w-4" />
            </Link>
          </div>
        </header>
        <main id="noi-dung" tabIndex={-1} className="mx-auto w-full max-w-[1760px] flex-1 px-4 pb-3 pt-4 outline-none sm:px-6">
          {passwordChanged && <Alert tone="success" className="mb-3">Đã đổi mật khẩu.</Alert>}
          {children}
        </main>
      </div>
      <ChangePasswordModal open={changingPassword} onClose={() => setChangingPassword(false)} onDone={() => setPasswordChanged(true)} />
    </div>
  );
}
