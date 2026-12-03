import { Suspense } from "react";
import Link from "next/link";
import { getManagerContext, getPinStatus } from "@/lib/auth";
import { ManageNav } from "@/components/ManageNav";
import { logoutAction } from "../auth-actions";

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/manage", label: "Live board" },
  { href: "/manage/assets", label: "Assets" },
  { href: "/manage/staff", label: "Staff" },
  { href: "/manage/maintenance", label: "Inspections" },
  { href: "/manage/history", label: "History" },
  { href: "/manage/kiosks", label: "Tablets" },
  { href: "/manage/reports", label: "Reports" },
  { href: "/manage/audit", label: "Admin log" },
  { href: "/manage/settings", label: "Settings" },
];

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  const { facility } = await getManagerContext();
  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className="no-print border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <Link href="/manage" className="text-lg font-bold text-brand-700">AssetTap</Link>
            <span className="ml-2 text-sm text-slate-600">{facility.name}</span>
          </div>
          <form action={logoutAction}><button className="btn btn-secondary min-h-10">Log out</button></form>
        </div>
        <ManageNav items={NAV} />
      </header>
      {/* Streams in on its own so a slow lookup never holds up the page */}
      <Suspense fallback={null}><PinLockBanner /></Suspense>
      <main id="main" className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}

async function PinLockBanner() {
  const pin = await getPinStatus();
  if (!pin.alert) return null;
  return (
    <div role="alert" className="no-print border-b-2 border-red-700 bg-red-50">
      <p className="mx-auto max-w-6xl px-4 py-3 font-medium text-red-900">
        There have been many wrong sign-in attempts in the last 15 minutes. Staff can still collect and return; individual people or places that are guessing are blocked automatically.{" "}
        <Link className="underline" href="/manage/staff">Review</Link>
      </p>
    </div>
  );
}
