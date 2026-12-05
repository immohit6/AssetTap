"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export interface NavItem { href: string; label: string }

/** Main navigation with a clear "you are here" (colour, weight and aria-current, never colour alone). */
export function ManageNav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const isCurrent = (href: string) => (href === "/manage" ? path === "/manage" : path === href || path.startsWith(href + "/"));
  return (
    <nav aria-label="Main" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2">
      {items.map((n) => {
        const current = isCurrent(n.href);
        return (
          <Link
            key={n.href} href={n.href} aria-current={current ? "page" : undefined}
            className={`whitespace-nowrap rounded-lg px-3 py-2 font-medium ${current ? "bg-brand-100 font-bold text-brand-900 underline decoration-2 underline-offset-4" : "text-slate-800 hover:bg-slate-100"}`}
          >{n.label}</Link>
        );
      })}
    </nav>
  );
}
