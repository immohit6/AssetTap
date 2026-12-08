"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavGroup } from "@/lib/manage-nav";

/** Grouped manager menu: a side column on large screens, a "Menu" button on phones and tablets. "You are here" is shown by colour, weight, underline and aria-current, never colour alone. */
export function ManageNav({ groups, children, sample = false }: { groups: NavGroup[]; children?: React.ReactNode; sample?: boolean }) {
  const path = usePathname();
  const isCurrent = (href: string) => (href === "/manage" ? path === "/manage" : path === href || path.startsWith(href + "/"));
  const current = groups.flatMap((g) => g.items).find((n) => isCurrent(n.href));
  const list = (
    <>
      {groups.map((g) => (
        <div key={g.id} className="mb-3">
          <p aria-hidden="true" className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-600">{g.label}</p>
          <ul aria-label={g.label}>
            {g.items.map((n) => {
              const here = isCurrent(n.href);
              return (
                <li key={n.href}>
                  <Link href={n.href} aria-current={here ? "page" : undefined}
                    className={`flex min-h-11 items-center rounded-lg px-3 py-2 font-medium ${here ? "bg-brand-100 font-bold text-brand-900 underline decoration-2 underline-offset-4" : "text-slate-800 hover:bg-slate-100"}`}>{n.label}</Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
  return (
    <>
      <details className="no-print group border-b border-slate-200 bg-white lg:hidden">
        <summary className="mx-auto flex min-h-11 max-w-6xl cursor-pointer list-none items-center justify-between px-4 font-semibold text-brand-900">
          <span>Menu{current ? `: ${current.label}` : ""}</span><span aria-hidden="true" className="text-xl group-open:rotate-180">⌄</span>
        </summary>
        <nav aria-label="Main (menu)" className="mx-auto max-w-6xl px-4 pb-3 pt-1">{list}</nav>
      </details>
      <div className={`mx-auto max-w-7xl lg:flex lg:gap-6 ${sample ? "" : "px-4 py-6"}`}>
        <nav aria-label="Main" className="no-print hidden w-60 shrink-0 lg:block">{list}</nav>
        {sample ? <div className="min-w-0 flex-1">{children}</div> : <main id="main" className="min-w-0 flex-1">{children}</main>}
      </div>
    </>
  );
}
