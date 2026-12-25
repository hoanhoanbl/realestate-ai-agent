"use client";

import { useMemo, useSyncExternalStore } from "react";

export type Role = "MANAGER" | "SALE";

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export interface Session {
  token: string;
  user: SessionUser;
}

const KEY = "re_session";
const CHANGE_EVENT = "re-session-change";

export function getSessionRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function getToken(): string | null {
  const raw = getSessionRaw();
  if (!raw) return null;
  try {
    return (JSON.parse(raw) as Session).token ?? null;
  } catch {
    return null;
  }
}

export function saveSession(session: Session): void {
  window.sessionStorage.setItem(KEY, JSON.stringify(session));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function clearSession(): void {
  window.sessionStorage.removeItem(KEY);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(callback: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

// undefined = chưa biết (đang render phía server), null = chưa đăng nhập
export function useSession(): Session | null | undefined {
  const raw = useSyncExternalStore<string | null | undefined>(
    subscribe,
    getSessionRaw,
    () => undefined,
  );
  return useMemo(() => {
    if (raw === undefined) return undefined;
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Session;
    } catch {
      return null;
    }
  }, [raw]);
}

// Chỉ quay lại đường dẫn nội bộ dưới /admin sau khi đăng nhập; giá trị lạ (//evil, \, %2f, ..) về trang tổng quan
export function safeNextPath(next: string | null): string {
  if (!next || !next.startsWith("/admin") || /[\\\u0000-\u001f]/.test(next)) return "/admin";
  const base = "http://noi-bo.invalid";
  const url = new URL(next, base);
  const path = url.pathname; // đã gộp các đoạn . và ..
  const inside = path === "/admin" || path.startsWith("/admin/");
  if (url.origin !== base || !inside || path.startsWith("/admin/login") || /%2f|%5c/i.test(path)) return "/admin";
  return path + url.search + url.hash;
}

// Trang đăng nhập kèm trang đang xem dở
export function loginPath(current: string): string {
  const next = safeNextPath(current);
  return next === "/admin" ? "/admin/login" : `/admin/login?next=${encodeURIComponent(next)}`;
}
