import type { Metadata } from "next";

export const metadata: Metadata = { title: "Lịch xem của bạn" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
