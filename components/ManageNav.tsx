"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import type { NavGroup } from "@/lib/manage-nav";
import { NavIcon } from "./NavIcon";

interface ManageNavProps {
  groups: NavGroup[];
  children?: React.ReactNode;
  sample?: boolean;
  rootHref?: string;
  rootSections?: readonly string[];
  navLabel?: string;
  mainClassName?: string;
  planSummary?: React.ReactNode;
  planTags?: Record<string, string>;
  /** "workspace": the customer workspace's full-height navy side column. "default": the light boxed column (operator console). */
  variant?: "default" | "workspace";
  /** Workspace only: brand and facility switcher at the top of the side column (large screens; small screens show them in the page header). */
  railHeader?: React.ReactNode;
  /** Workspace only: sign-out at the foot of the side column. */
  railFooter?: React.ReactNode;
  /** Workspace only: notification link and other tools on the right of the top bar (large screens). */
  tools?: React.ReactNode;
  /** Workspace only: banners shown above every page. */
  notices?: React.ReactNode;
}

/** Grouped workspace navigation with a desktop side column and a compact menu. */
export function ManageNav(props: ManageNavProps) {
  return props.variant === "workspace" ? <WorkspaceNav {...props} /> : <DefaultNav {...props} />;
}

function useCurrent(groups: NavGroup[], rootHref: string, rootSections: readonly string[]) {
  const path = usePathname();
  const within = (href: string) => path === href || path.startsWith(href + "/");
  const isCurrent = (href: string) => href === rootHref ? path === rootHref || rootSections.some(within) : within(href);
  const currentGroup = groups.find((g) => g.items.some((n) => isCurrent(n.href)));
  const current = currentGroup?.items.find((n) => isCurrent(n.href));
  return { path, isCurrent, current, currentGroup };
}

function DefaultNav({
  groups, children, sample = false, rootHref = "/manage", rootSections = [], navLabel = "Main", mainClassName = "", planSummary, planTags,
}: ManageNavProps) {
  const { path, isCurrent, current } = useCurrent(groups, rootHref, rootSections);
  const menu = useRef<HTMLDetailsElement>(null);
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
                    className={`flex min-h-11 flex-wrap items-center justify-between gap-x-2 rounded-lg px-3 py-2 text-sm font-semibold ${here ? "bg-brand-100 font-bold text-brand-900 underline decoration-2 underline-offset-4" : "text-slate-800 hover:bg-brand-50"}`}>
                    <span>{n.label}</span>
                    {planTags?.[n.href] && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-brand-900 no-underline"><span className="sr-only">Included in </span>{planTags[n.href]}</span>}
                  </Link>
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
        <nav aria-label={`${navLabel} (menu)`} className="mx-auto max-w-6xl space-y-2 px-4 pb-3 pt-1">{planSummary}{list}</nav>
      </details>
      <div className={`mx-auto max-w-[90rem] lg:flex lg:items-start lg:gap-8 ${sample ? "" : "px-4 py-6 sm:px-6 lg:px-8 lg:py-8"}`}>
        <nav aria-label={navLabel} className="workspace-rail no-print hidden w-56 shrink-0 lg:block xl:w-60">{planSummary}{list}</nav>
        {sample ? <div className="min-w-0 flex-1">{children}</div> : <main id="main" className={`workspace-main min-w-0 flex-1 ${mainClassName}`}>{children}</main>}
      </div>
    </>
  );
}

function WorkspaceNav({
  groups, children, sample = false, rootHref = "/manage", rootSections = [], navLabel = "Main", mainClassName = "", planSummary, planTags,
  railHeader, railFooter, tools, notices,
}: ManageNavProps) {
  const { path, isCurrent, current, currentGroup } = useCurrent(groups, rootHref, rootSections);
  const menu = useRef<HTMLDetailsElement>(null);
  const list = (
    <div className="space-y-3">
      {groups.map((g) => (
        <div key={g.id}>
          <p aria-hidden="true" className="mb-0.5 px-3 text-xs font-semibold text-[#a9bfcc]">{g.label}</p>
          <ul aria-label={g.label}>
            {g.items.map((n) => {
              const here = isCurrent(n.href);
              return (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={here ? (path === n.href ? "page" : "location") : undefined}
                    onNavigate={() => { if (menu.current) menu.current.open = false; }}
                    className={`flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 text-sm ${here ? "bg-[#0e8a7d] font-bold text-white" : "font-medium text-[#dbe6ec] hover:bg-white/10 hover:text-white"}`}>
                    <NavIcon href={n.href} />
                    <span className="min-w-0 flex-1">{n.label}</span>
                    {planTags?.[n.href] && <span className="rounded-full bg-white/12 px-2 py-0.5 text-xs font-semibold text-[#dbe6ec]"><span className="sr-only">Included in </span>{planTags[n.href]}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
  return (
    <div className={`manage-workspace lg:flex lg:items-stretch ${sample ? "" : "min-h-screen"}`}>
      <nav aria-label={navLabel} className="workspace-rail-dark no-print hidden w-64 shrink-0 flex-col gap-5 px-3.5 py-5 lg:flex">
        {railHeader}
        {list}
        <div className="mt-auto space-y-3">{planSummary}{railFooter}</div>
      </nav>
      <div className="min-w-0 flex-1">
        <details ref={menu} className="workspace-mobile-nav-dark no-print group lg:hidden">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 font-semibold text-white [&::-webkit-details-marker]:hidden">
            <span>Menu{current ? `: ${current.label}` : ""}</span>
            <span aria-hidden="true" className="size-2 shrink-0 -translate-y-0.5 rotate-45 border-r-2 border-b-2 group-open:translate-y-0.5 group-open:-rotate-135" />
          </summary>
          <nav aria-label={`${navLabel} (menu)`} className="space-y-4 px-3 pb-4 pt-1">{planSummary}{list}</nav>
        </details>
        {!sample && (
          <div className="no-print mx-auto hidden max-w-[80rem] items-center justify-between gap-4 px-6 pt-5 lg:flex xl:px-10">
            <p className="text-sm text-slate-700">
              {currentGroup && current ? <>{currentGroup.label}<span aria-hidden="true" className="px-1.5">/</span><span className="font-semibold text-brand-900">{current.label}</span></> : null}
            </p>
            <div className="flex items-center gap-2">{tools}</div>
          </div>
        )}
        {notices}
        {sample ? <div className="min-w-0 p-4">{children}</div> : <main id="main" className={`workspace-main mx-auto min-w-0 max-w-[80rem] px-4 py-6 sm:px-6 lg:pt-5 lg:pb-12 xl:px-10 ${mainClassName}`}>{children}</main>}
      </div>
    </div>
  );
}
