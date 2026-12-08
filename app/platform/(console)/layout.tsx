import { logoutAction } from "@/app/auth-actions";
import { BrandWordmark } from "@/components/BrandWordmark";
import { ManageNav } from "@/components/ManageNav";
import { Badge, Button } from "@/components/ui";
import type { NavGroup } from "@/lib/manage-nav";
import { platformCan, requirePlatform } from "@/lib/platform";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const { me, user } = await requirePlatform("view_customers");
  const owner = platformCan(me, "owner");
  const groups: NavGroup[] = [
    {
      id: "customers",
      label: "Customer support",
      items: [
        ...(owner ? [{ href: "/platform", label: "Organisations" }] : []),
        { href: "/platform/customers", label: "Customers" },
        { href: "/platform/mfa-recovery", label: "Sign-in recovery" },
      ],
    },
  ];

  if (owner) {
    groups.push(
      {
        id: "billing",
        label: "Billing and plans",
        items: [
          { href: "/platform/pricing", label: "Billing and pricing" },
          { href: "/platform/revenue", label: "Revenue" },
          { href: "/platform/billing-health", label: "Billing health" },
          { href: "/platform/plans", label: "Plans" },
          { href: "/platform/plan-changes", label: "Plan changes" },
          { href: "/platform/pilots", label: "Pilots" },
          { href: "/platform/grants", label: "Extra access" },
        ],
      },
      {
        id: "product",
        label: "Product settings",
        items: [
          { href: "/platform/features", label: "Features" },
          { href: "/platform/templates", label: "Templates" },
          { href: "/platform/email-wording", label: "E-mail wording" },
          { href: "/platform/fault-categories", label: "Fault categories" },
        ],
      },
      {
        id: "operations",
        label: "Platform operations",
        items: [
          { href: "/platform/health", label: "System health" },
          { href: "/platform/emergency", label: "Emergency" },
          { href: "/platform/jobs", label: "Scheduled tasks" },
          { href: "/platform/audit", label: "Audit history" },
          { href: "/platform/admins", label: "Platform staff" },
        ],
      },
    );
  }

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className="workspace-header no-print">
        <div className="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <BrandWordmark className="text-brand-900" />
            <Badge>{me.role === "owner" ? "Platform owner" : "Service administrator"}</Badge>
          </div>
          <form action={logoutAction} className="flex min-w-0 items-center gap-3 text-sm text-slate-700">
            <span className="hidden wrap-anywhere sm:inline">{user.email}</span>
            <Button type="submit" variant="secondary" className="shrink-0">Log out</Button>
          </form>
        </div>
      </header>
      <ManageNav
        groups={groups}
        rootHref="/platform"
        rootSections={["/platform/organisations", "/platform/clients"]}
        navLabel="Platform console"
        mainClassName="platform-console"
      >
        {children}
      </ManageNav>
    </>
  );
}
