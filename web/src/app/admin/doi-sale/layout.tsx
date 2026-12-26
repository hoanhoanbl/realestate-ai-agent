import type { Metadata } from "next";

export const metadata: Metadata = { title: "Đội sale" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
