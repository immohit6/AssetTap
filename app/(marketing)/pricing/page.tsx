import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";

export const metadata: Metadata = { title: "Pricing" };

const formatAud = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

export default async function Page() {
  const { monthlyPrice, annualPrice } = await getSiteSettings();
  const savings = monthlyPrice * 12 - annualPrice;
  return (
    <section className="pricing landing-detail" aria-labelledby="pricing-title">
      <div className="wrap">
        <h1 className="page-title" id="pricing-title">Pricing for care homes</h1>
        <p className="section-intro">
          One plan per facility includes QR labels, staff collection and return, the manager equipment board,
          overdue flags and history export.
        </p>
        <div className="price-options">
          <article className="price-card">
            <h2>Monthly</h2>
            <p className="price"><strong>A{formatAud.format(monthlyPrice)}</strong> per facility per month</p>
          </article>
          <article className="price-card price-card-annual">
            <h2>Annual</h2>
            <p className="price"><strong>A{formatAud.format(annualPrice)}</strong> per facility per year</p>
            <p>Billed annually.{savings > 0 && ` Save A${formatAud.format(savings)} compared with monthly billing.`}</p>
          </article>
        </div>
        <div className="pricing-notes"><p>Prices in Australian dollars (AUD).</p></div>
        <div className="route-actions">
          <Link className="button" href="/contact">Contact us</Link>
          <Link className="text-link" href="/contact#multi-site">Request a multi-site quote</Link>
        </div>
      </div>
    </section>
  );
}
