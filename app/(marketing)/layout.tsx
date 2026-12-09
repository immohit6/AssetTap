import Link from "next/link";
import { BrandWordmark } from "@/components/BrandWordmark";
import { SITE_NAME } from "@/lib/site";
import PublicNav from "./PublicNav";
import "../marketing.css";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="marketing">
      <a className="skip" href="#main">Skip to content</a>
      <header className="header">
        <div className="wrap header-inner">
          <BrandWordmark href="/" className="marketing-wordmark" />
          <PublicNav />
          <Link className="button button-outline account-link" href="/login">Manager log in</Link>
        </div>
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="footer">
        <div className="wrap footer-inner">
          <div><BrandWordmark href="/" className="marketing-wordmark" /><p className="copyright">© {new Date().getFullYear()} {SITE_NAME}</p></div>
          <nav className="foot-links" aria-label="Footer navigation">
            <Link href="/about">About us</Link>
            <Link href="/contact">Contact us</Link>
            <Link href="/privacy">Privacy (draft)</Link>
            <Link href="/terms">Terms (draft)</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
