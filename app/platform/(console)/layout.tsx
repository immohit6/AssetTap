import { logoutAction } from "@/app/auth-actions";
import { BrandWordmark } from "@/components/BrandWordmark";
import { ManageNav } from "@/components/ManageNav";
import { Badge, Button } from "@/components/ui";
import type { NavGroup } from "@/lib/manage-nav";
import { platformCan, requirePlatform } from "@/lib/platform";
import { ConsoleBreadcrumb } from "./ConsoleBreadcrumb";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const { me, user } = await requirePlatform("view_customers");
  const owner = platformCan(me, "owner");
  const groups: NavGroup[] = [
    ...(owner ? [{ id: "business", label: "Business", items: [{ href: "/platform", label: "Business overview" }] }] : []),
    {
      id: "customers",
      label: "Customers and facilities",
      items: [
        { href: "/platform/customers", label: "Customers" },
        { href: "/platform/enquiries", label: "Website enquiries" },
        ...(owner ? [{ href: "/platform/clients/new", label: "Set up a client" }] : []),
        { href: "/platform/mfa-recovery", label: "Sign-in recovery" },
      ],
    },
  ];

  if (owner) {
    groups.push(
      {
        id: "plans",
        label: "Plans and pricing",
        items: [
          { href: "/platform/plans", label: "Plan builder" },
          { href: "/platform/pricing", label: "Pricing versions and promotions" },
        ],
      },
      {
        id: "access",
        label: "Features and access",
        items: [
          { href: "/platform/features", label: "Features" },
          { href: "/platform/pilots", label: "Pilots" },
          { href: "/platform/grants", label: "Extra access" },
        ],
      },
      {
        id: "product",
        label: "Templates and configuration",
        items: [
          { href: "/platform/templates", label: "Templates" },
          { href: "/platform/email-wording", label: "Email wording" },
          { href: "/platform/fault-categories", label: "Fault categories" },
          { href: "/platform/company", label: "Company details" },
          { href: "/platform/legal", label: "Terms and Privacy" },
        ],
      },
      {
        id: "billing",
        label: "Revenue and billing",
        items: [
          { href: "/platform/revenue", label: "Revenue" },
          { href: "/platform/billing-health", label: "Billing health" },
          { href: "/platform/plan-changes", label: "Customer plan changes" },
        ],
      },
      {
        id: "operations",
        label: "System health and security",
        items: [
          { href: "/platform/health", label: "System health" },
          { href: "/platform/jobs", label: "Scheduled tasks" },
        ],
      },
      {
        id: "administration",
        label: "Audit and administration",
        items: [
          { href: "/platform/audit", label: "Audit history" },
          { href: "/platform/admins", label: "Platform staff" },
        ],
      },
      {
        id: "emergency",
        label: "Incident response",
        items: [{ href: "/platform/emergency", label: "Emergency controls" }],
      },
    );
  }

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className="brand-masthead no-print">
        <div className="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <BrandWordmark href={owner ? "/platform" : "/platform/customers"} />
            <Badge>{owner ? "Platform owner" : "Service administrator"}</Badge>
          </div>
          <form action={logoutAction} className="flex min-w-0 flex-wrap items-center gap-3 text-sm text-brand-100">
            <span className="hidden wrap-anywhere sm:inline">{user.email}</span>
            <Button type="submit" variant="secondary" className="shrink-0">Log out</Button>
          </form>
        </div>
      </header>
      <div className="[&_.workspace-rail]:lg:sticky [&_.workspace-rail]:lg:top-5 [&_.workspace-rail]:lg:max-h-[calc(100dvh-2.5rem)] [&_.workspace-rail]:lg:overflow-y-auto [&_.workspace-rail]:border-slate-200 [&_.workspace-rail]:bg-white">
        <ManageNav
          groups={groups}
          rootHref="/platform"
          rootSections={["/platform/organisations"]}
          navLabel="Platform console"
          mainClassName="platform-console"
        >
          <ConsoleBreadcrumb groups={groups} owner={owner} />
          {children}
        </ManageNav>
      </div>
    </>
  );
}
