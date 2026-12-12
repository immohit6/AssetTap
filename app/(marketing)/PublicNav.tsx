"use client";

import Link from "next/link";
import { useRef } from "react";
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
  const menu = useRef<HTMLDetailsElement>(null);
  const navLinks = links.map(([href, label]) => (
    <Link key={href} href={href} aria-current={current === href ? "page" : undefined}
      onNavigate={() => { if (menu.current) menu.current.open = false; }}>{label}</Link>
  ));
  return (
    <>
      <nav className="nav public-desktop-nav" aria-label="Main navigation">{navLinks}</nav>
      <details ref={menu} className="public-menu">
        <summary>Menu <span aria-hidden="true" /></summary>
        <nav className="nav" aria-label="Main navigation">
          {navLinks}
          <Link href="/login" className="menu-only">Manager log in</Link>
          <Link href="/contact" className="menu-only menu-cta" onNavigate={() => { if (menu.current) menu.current.open = false; }}>Ask for a demo</Link>
        </nav>
      </details>
    </>
  );
}
