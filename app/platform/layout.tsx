import type { Metadata } from "next";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { default: "Asset Tap - Operator", template: "Asset Tap - %s" }, robots: { index: false, follow: false } };

/** The private operator portal. Customers never see a link to it; the database refuses anyone who is not platform staff. */
export default function PlatformRootLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-slate-50">{children}</div>;
}
