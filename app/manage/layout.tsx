import { Suspense } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { ManagerNav } from "@/components/ManagerNav";
import { getManagerContext, getPinStatus } from "@/lib/auth";
import { logoutAction } from "../auth-actions";

export const dynamic = "force-dynamic";

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  const { facility } = await getManagerContext();
  return (
    <div className="min-h-screen bg-[#f7f7ef] lg:grid lg:grid-cols-[14.5rem_minmax(0,1fr)] print:block print:bg-white">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className="no-print bg-brand-900 text-white">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:sticky lg:top-0 lg:flex lg:max-h-dvh lg:min-h-dvh lg:flex-col lg:overflow-y-auto lg:px-5 lg:py-7">
          <div className="flex items-center justify-between gap-3 lg:block">
            <div className="min-w-0">
              <Link href="/manage" className="inline-flex rounded-sm focus-visible:outline-white">
                <BrandMark inverse />
              </Link>
              <div className="mt-1 text-sm leading-5 wrap-anywhere text-teal-50/75 lg:mt-3">{facility.name}</div>
            </div>
            <form action={logoutAction} className="shrink-0 lg:hidden">
              <button className="min-h-11 rounded-xl border border-white/20 px-3 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-white">Log out</button>
            </form>
          </div>

          <ManagerNav compact className="mt-3 lg:hidden" />
          <ManagerNav className="mt-8 hidden lg:block" />

          <form action={logoutAction} className="mt-auto hidden border-t border-white/20 pt-4 lg:block">
            <button className="min-h-11 w-full rounded-xl border border-white/20 px-3 text-left text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-white">Log out</button>
          </form>
        </div>
      </header>

      <div className="min-w-0">
        {/* Streams in on its own so a slow lookup never holds up the page */}
        <Suspense fallback={null}><PinLockBanner /></Suspense>
        <main id="main" className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-9 print:max-w-none print:p-0">{children}</main>
      </div>
    </div>
  );
}

async function PinLockBanner() {
  const pin = await getPinStatus();
  if (!pin.locked) return null;
  return (
    <div role="alert" className="no-print border-b-2 border-red-700 bg-red-50">
      <p className="mx-auto max-w-7xl px-4 py-3 font-medium text-red-900 sm:px-6 lg:px-8">
        PIN entry is locked because of too many wrong PIN attempts. Staff can&apos;t collect or return until it clears.{" "}
        <Link className="underline" href="/manage/staff">Review and unlock</Link>
      </p>
    </div>
  );
}
