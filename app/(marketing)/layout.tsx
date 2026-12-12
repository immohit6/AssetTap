import Link from "next/link";
import { BrandWordmark } from "@/components/BrandWordmark";
import { SITE_NAME, TAGLINE } from "@/lib/site";
import PublicNav from "./PublicNav";
import "../marketing.css";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="marketing">
      <a className="skip" href="#main">Skip to content</a>
      <header className="site-header">
        <div className="wrap header-inner">
          <BrandWordmark href="/" />
          <PublicNav />
          <div className="header-actions">
            <Link className="login-link" href="/login">Manager log in</Link>
            <Link className="button button-small" href="/contact">Ask for a demo</Link>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="site-footer">
        <div className="wrap footer-grid">
          <div className="footer-brand">
            <BrandWordmark href="/" />
            <p>{TAGLINE}</p>
            <p className="copyright">© {new Date().getFullYear()} {SITE_NAME}</p>
          </div>
          <nav aria-label="Explore AssetTap">
            <h2>Explore</h2>
            <Link href="/how-it-works">How it works</Link>
            <Link href="/for-managers">For managers</Link>
            <Link href="/pricing">Pricing</Link>
          </nav>
          <nav aria-label="Company">
            <h2>Company</h2>
            <Link href="/about">About us</Link>
            <Link href="/contact">Contact us</Link>
            <Link href="/login">Manager log in</Link>
          </nav>
          <nav aria-label="Legal">
            <h2>Legal</h2>
            <Link href="/privacy">Privacy (draft)</Link>
            <Link href="/terms">Terms (draft)</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
