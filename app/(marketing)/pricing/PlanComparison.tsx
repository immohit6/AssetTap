"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { requestPublicCatalogue, signupHref, type PublicCatalogue } from "./publicCatalogue";

const format = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", currencyDisplay: "narrowSymbol" });
const money = (cents: number) => format.format(cents / 100);

export default function PlanComparison({ contactEmail }: { contactEmail: string }) {
  const [annual, setAnnual] = useState(false);
  const [catalogue, setCatalogue] = useState<PublicCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    void requestPublicCatalogue(controller.signal).then(data => {
      if (!controller.signal.aborted) setCatalogue(data);
      // Also finish loading on timeout; an unmounted component is harmless.
      setLoading(false);
    }).finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, []);
  if (loading) return <p role="status" style={{ marginTop: 24 }}>Loading current subscription plans…</p>;
  if (!catalogue) return (
    <div className="price-card" style={{ marginTop: 24 }}>
      <h2>Plans temporarily unavailable</h2>
      <p>Contact us for current pricing and pilot availability. Online signup and payment are unavailable through this page until the subscription catalogue is connected.</p>
      <div className="route-actions"><Link className="button" href="/contact">Enquire about AssetTap</Link></div>
    </div>
  );
  const interval = annual ? "annual" : "monthly";
  const test = catalogue.mode === "test";
  return (
    <>
      <p role="status" style={{ marginTop: 24 }}>
        {test ? "Test environment — no real charges. " : catalogue.mode === "enquiry" ? "Online payment is not enabled. " : ""}
        {catalogue.trial_days}-day card-free trial. Create and verify a manager account, then set up your facility to begin.
      </p>
      <div role="group" aria-label="Billing interval" className="route-actions">
        <button type="button" className={annual ? "button button-outline" : "button"} aria-pressed={!annual} onClick={() => setAnnual(false)}>Monthly</button>
        <button type="button" className={annual ? "button" : "button button-outline"} aria-pressed={annual} onClick={() => setAnnual(true)}>Annual</button>
      </div>
      <p role="status" style={{ marginTop: 12 }}>{annual ? "Annual billing selected. Monthly equivalents are rounded; the full yearly amount is billed." : "Monthly billing selected."} Prices in AUD {catalogue.tax === "exclusive" ? "excluding GST" : "including GST"}.</p>
      <div className="price-options" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 245px), 1fr))", maxWidth: "none" }}>
        {catalogue.plans.map(plan => {
          const subject = encodeURIComponent(`AssetTap enquiry — ${plan.name} — ${interval}`);
          const savings = plan.monthly_cents * 12 - plan.annual_cents;
          return (
            <article className={plan.key === "professional" ? "price-card price-card-annual" : "price-card"} key={plan.key} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <h2>{plan.name}</h2>
              <p className="price"><strong>{money(annual ? plan.annual_cents / 12 : plan.monthly_cents)}</strong> per facility / month{annual ? " (equivalent)" : ""}</p>
              <p>{annual ? `${money(plan.annual_cents)} billed yearly${savings > 0 ? ` · save ${money(savings)}` : ""}` : `${money(plan.monthly_cents)} billed monthly`}</p>
              <p><b>Up to {plan.active_assets_per_facility} active assets per facility</b></p>
              <ul style={{ paddingInlineStart: 20, lineHeight: 1.65, fontSize: 14, margin: 0 }}>
                <li>Unlimited staff</li>
                {plan.features.map(feature => <li key={feature.key}>{feature.name}{feature.release_status === "enabled" ? "" : " — not yet available"}</li>)}
              </ul>
              <Link style={{ marginTop: "auto" }} className={plan.key === "professional" ? "button" : "button button-outline"} href={signupHref(plan.key, interval)}>{test ? "Start test trial" : "Start free trial"} — {plan.name}</Link>
              <a className="text-link" href={`mailto:${contactEmail}?subject=${subject}`}>Enquire about {plan.name}</a>
            </article>
          );
        })}
      </div>
      <p style={{ marginTop: 12, fontSize: 14 }}>Choosing a plan is not a purchase. You must complete account verification and facility setup. Any paid subscription is managed separately by an authorised billing owner. <Link className="text-link" href="/contact">Contact us</Link>.</p>
    </>
  );
}
