import Link from "next/link";
import { getManagerContext } from "@/lib/auth";
import { logoutAction } from "../auth-actions";

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/manage", label: "Live board" },
  { href: "/manage/assets", label: "Assets" },
  { href: "/manage/staff", label: "Staff" },
  { href: "/manage/history", label: "History" },
  { href: "/manage/kiosks", label: "Tablets" },
  { href: "/manage/audit", label: "Admin log" },
];

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  const { facility, supabase } = await getManagerContext();
  const { data: pin } = await supabase.rpc("facility_pin_status", { p_facility_id: facility.id });
  const locked = Boolean((pin as { locked?: boolean } | null)?.locked);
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
        <nav aria-label="Main" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2">
          {NAV.map((n) => <Link key={n.href} href={n.href} className="whitespace-nowrap rounded-lg px-3 py-2 font-medium text-slate-800 hover:bg-slate-100">{n.label}</Link>)}
        </nav>
      </header>
      {locked && (
        <div role="alert" className="no-print border-b-2 border-red-700 bg-red-50">
          <p className="mx-auto max-w-6xl px-4 py-3 font-medium text-red-900">
            PIN entry is locked because of too many wrong PIN attempts. Staff can&apos;t collect or return until it clears.{" "}
            <Link className="underline" href="/manage/staff">Review and unlock</Link>
          </p>
        </div>
      )}
      <main id="main" className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
