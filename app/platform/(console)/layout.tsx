import Link from "next/link";
import { logoutAction } from "@/app/auth-actions";
import { platformCan, requirePlatform } from "@/lib/platform";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const { me, user } = await requirePlatform("view_customers");
  const links = [
    platformCan(me, "owner") && { href: "/platform", label: "Organisations" },
    { href: "/platform/customers", label: "Customers" },
    { href: "/platform/mfa-recovery", label: "MFA recovery" },
    platformCan(me, "owner") && { href: "/platform/pricing", label: "Billing and pricing" },
    platformCan(me, "owner") && { href: "/platform/revenue", label: "Revenue" },
    platformCan(me, "owner") && { href: "/platform/billing-health", label: "Billing health" },
    platformCan(me, "owner") && { href: "/platform/plans", label: "Plans" },
    platformCan(me, "owner") && { href: "/platform/features", label: "Features" },
    platformCan(me, "owner") && { href: "/platform/templates", label: "Templates" },
    platformCan(me, "owner") && { href: "/platform/email-wording", label: "E-mail wording" },
    platformCan(me, "owner") && { href: "/platform/fault-categories", label: "Fault categories" },
    platformCan(me, "owner") && { href: "/platform/grants", label: "Extra access" },
    platformCan(me, "owner") && { href: "/platform/plan-changes", label: "Plan changes" },
    platformCan(me, "owner") && { href: "/platform/pilots", label: "Pilots" },
    platformCan(me, "owner") && { href: "/platform/health", label: "System health" },
    platformCan(me, "owner") && { href: "/platform/emergency", label: "Emergency" },
    platformCan(me, "owner") && { href: "/platform/jobs", label: "Daily job" },
    platformCan(me, "owner") && { href: "/platform/audit", label: "Audit history" },
    platformCan(me, "owner") && { href: "/platform/admins", label: "Platform staff" },
  ].filter(Boolean) as { href: string; label: string }[];
  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <span className="text-lg font-bold text-brand-700">AssetTap</span>
          <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-white">{me.role === "owner" ? "Platform owner" : "Service administrator"}</span>
          <nav aria-label="Operator" className="flex flex-wrap gap-3 text-sm">
            {links.map((l) => <Link key={l.href} href={l.href} className="underline-offset-4 hover:underline">{l.label}</Link>)}
          </nav>
          <form action={logoutAction} className="ml-auto flex items-center gap-2 text-sm text-slate-600">
            <span className="hidden sm:inline">{user.email}</span><button className="underline">Log out</button>
          </form>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </>
  );
}
