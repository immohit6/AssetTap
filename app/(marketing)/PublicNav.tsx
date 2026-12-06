"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  ["/how-it-works", "How it works"],
  ["/for-managers", "For managers"],
  ["/pricing", "Pricing"],
  ["/about", "About us"],
  ["/contact", "Contact us"],
] as const;

export default function PublicNav() {
  const current = usePathname();
  return (
    <nav className="nav" aria-label="Main navigation">
      {links.map(([href, label]) => (
        <Link key={href} href={href} aria-current={current === href ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
}
