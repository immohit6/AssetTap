"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import type { NavGroup } from "@/lib/manage-nav";

interface ManageNavProps {
  groups: NavGroup[];
  children?: React.ReactNode;
  sample?: boolean;
  rootHref?: string;
  rootSections?: readonly string[];
  navLabel?: string;
  mainClassName?: string;
}

/** Grouped workspace navigation with a desktop side column and a compact menu. */
export function ManageNav({
  groups, children, sample = false, rootHref = "/manage", rootSections = [], navLabel = "Main", mainClassName = "",
}: ManageNavProps) {
  const path = usePathname();
  const menu = useRef<HTMLDetailsElement>(null);
  const within = (href: string) => path === href || path.startsWith(href + "/");
  const isCurrent = (href: string) => href === rootHref ? path === rootHref || rootSections.some(within) : within(href);
  const current = groups.flatMap((g) => g.items).find((n) => isCurrent(n.href));
  const list = (
    <>
      {groups.map((g) => (
        <div key={g.id} className="workspace-nav-group">
          <p aria-hidden="true" className="mb-1 rounded-lg bg-brand-900 px-3 py-2 text-base leading-snug font-extrabold text-white">{g.label}</p>
          <ul aria-label={g.label}>
            {g.items.map((n) => {
              const here = isCurrent(n.href);
              return (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={here ? (path === n.href ? "page" : "location") : undefined}
                    onNavigate={() => { if (menu.current) menu.current.open = false; }}
                    className={`flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-semibold ${here ? "bg-brand-100 font-bold text-brand-900 underline decoration-2 underline-offset-4" : "text-slate-800 hover:bg-brand-50"}`}>{n.label}</Link>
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
      <details ref={menu} className="workspace-mobile-nav no-print group lg:hidden">
        <summary className="mx-auto flex min-h-11 max-w-6xl cursor-pointer list-none items-center justify-between gap-3 px-4 font-semibold text-brand-900 [&::-webkit-details-marker]:hidden">
          <span>Menu{current ? `: ${current.label}` : ""}</span>
          <span aria-hidden="true" className="size-2 shrink-0 -translate-y-0.5 rotate-45 border-r-2 border-b-2 group-open:translate-y-0.5 group-open:-rotate-135" />
        </summary>
        <nav aria-label={`${navLabel} (menu)`} className="mx-auto max-w-6xl space-y-2 px-4 pb-3 pt-1">{list}</nav>
      </details>
      <div className={`mx-auto max-w-[90rem] lg:flex lg:items-start lg:gap-8 ${sample ? "" : "px-4 py-6 sm:px-6 lg:px-8 lg:py-8"}`}>
        <nav aria-label={navLabel} className="workspace-rail no-print hidden w-56 shrink-0 lg:block xl:w-60">{list}</nav>
        {sample ? <div className="min-w-0 flex-1">{children}</div> : <main id="main" className={`workspace-main min-w-0 flex-1 ${mainClassName}`}>{children}</main>}
      </div>
    </>
  );
}
