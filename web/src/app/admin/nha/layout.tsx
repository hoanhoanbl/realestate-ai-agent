import type { Metadata } from "next";

export const metadata: Metadata = { title: "Quản lý nhà" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
