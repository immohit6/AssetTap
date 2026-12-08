"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";

const NAV = [
  { href: "/manage", label: "Live board" },
  { href: "/manage/assets", label: "Assets" },
  { href: "/manage/staff", label: "Staff" },
  { href: "/manage/history", label: "History" },
  { href: "/manage/kiosks", label: "Tablets" },
  { href: "/manage/audit", label: "Admin log" },
] as const;

export function ManagerNav({ className, compact = false }: { className?: string; compact?: boolean }) {
  const pathname = usePathname();
  const section = pathname === "/manage/labels" ? "/manage/assets" : pathname.split("/").slice(0, 3).join("/");
  const active = NAV.find((item) => item.href === section);
  const disclosure = useRef<HTMLDetailsElement>(null);

  const links = (
    <nav aria-label="Manager workspace" className="grid gap-1">
      {NAV.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={pathname === item.href ? "page" : active === item ? "location" : undefined}
          onNavigate={() => { if (disclosure.current) disclosure.current.open = false; }}
          className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors focus-visible:outline-white ${
            active === item
              ? "bg-white/14 text-white"
              : "text-teal-50/80 hover:bg-white/8 hover:text-white"
          }`}
        >
          <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${active === item ? "bg-teal-200" : "bg-white/30"}`} />
          {item.label}
        </Link>
      ))}
    </nav>
  );

  return compact ? (
    <details className={`group ${className ?? ""}`} ref={disclosure}>
      <summary className="flex min-h-11 list-none cursor-pointer items-center justify-between gap-4 rounded-xl border border-white/20 px-3 text-sm font-semibold text-white focus-visible:outline-white [&::-webkit-details-marker]:hidden">
        <span><span className="text-teal-50/70">Menu</span>{active ? ` · ${active.label}` : ""}</span>
        <span aria-hidden className="h-2 w-2 -translate-y-0.5 rotate-45 border-r-2 border-b-2 border-teal-100 group-open:translate-y-0.5 group-open:-rotate-135 motion-safe:transition-transform" />
      </summary>
      <div className="pt-2">{links}</div>
    </details>
  ) : (
    <div className={className}>{links}</div>
  );
}
