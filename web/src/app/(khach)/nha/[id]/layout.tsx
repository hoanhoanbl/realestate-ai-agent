import type { Metadata } from "next";

export const metadata: Metadata = { title: "Chi tiết căn nhà" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
