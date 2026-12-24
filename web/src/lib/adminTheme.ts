"use client";

import { useSyncExternalStore } from "react";

export type AdminTheme = "light" | "dark";

const KEY = "re_admin_theme";
const CHANGE_EVENT = "re-admin-theme-change";

function read(): AdminTheme {
  try {
    return window.localStorage.getItem(KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function subscribe(callback: () => void): () => void {
  window.addEventListener("storage", callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

export function useAdminTheme(): AdminTheme {
  return useSyncExternalStore(subscribe, read, () => "light");
}

// Gắn vào <html> để đổi màu cả lớp phủ và thân trang. null = khu khách, trang đăng nhập, trang in: luôn nền sáng
export function applyAdminTheme(theme: AdminTheme | null): void {
  if (theme) document.documentElement.dataset.adminTheme = theme;
  else delete document.documentElement.dataset.adminTheme;
}

export function setAdminTheme(theme: AdminTheme): void {
  const change = () => {
    applyAdminTheme(theme);
    try {
      window.localStorage.setItem(KEY, theme);
    } catch {
      // Trình duyệt chặn localStorage: vẫn đổi màu cho lần xem này
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Hoà hai nền vào nhau thay vì đổi màu đột ngột; trình duyệt cũ thì đổi ngay
  if (!reduced && "startViewTransition" in document) document.startViewTransition(change);
  else change();
}
