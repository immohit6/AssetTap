"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavGroup } from "@/lib/manage-nav";

export function ConsoleBreadcrumb({ groups, owner }: { groups: NavGroup[]; owner: boolean }) {
  const path = usePathname();
  const home = owner ? "/platform" : "/platform/customers";
  if (path === home) return null;

  const group = groups.find(({ items }) => items.some(({ href }) => href !== home && (path === href || path.startsWith(href + "/"))));
  const item = group?.items.find(({ href }) => href !== home && (path === href || path.startsWith(href + "/")));
  const nested = item && path !== item.href;
  const current = path.startsWith("/platform/organisations/") ? "Organisation details" : item?.label ?? "Details";

  return (
    <nav aria-label="Breadcrumb" className="mb-3 no-print">
      <ol className="flex flex-wrap items-center gap-x-2 text-sm text-slate-700" role="list">
        <li><Link href={home} className="inline-flex min-h-11 items-center font-semibold text-brand-900 underline underline-offset-4">{owner ? "Business overview" : "Customers"}</Link></li>
        <li aria-hidden="true">/</li>
        {nested && (
          <>
            <li><Link className="inline-flex min-h-11 items-center font-semibold text-brand-900 underline underline-offset-4" href={item.href}>{item.label}</Link></li>
            <li aria-hidden="true">/</li>
          </>
        )}
        <li aria-current="page" className="font-semibold">{nested ? "Details" : current}</li>
      </ol>
    </nav>
  );
}
