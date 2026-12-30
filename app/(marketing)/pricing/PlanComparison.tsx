"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { capacityLabel } from "@/lib/billing/public-catalogue";
import type { Interval } from "@/lib/billing/plans";
import { findEquipmentPlan, requestPublicCatalogue, signupHref, type PublicCatalogue } from "./publicCatalogue";
import styles from "./pricing.module.css";

const format = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", currencyDisplay: "narrowSymbol" });
const money = (cents: number) => format.format(cents / 100);
const formatCount = (count: number) => count.toLocaleString("en-AU");

export default function PlanComparison({ contactEmail, initialCatalogue = null }: { contactEmail: string; initialCatalogue?: PublicCatalogue | null }) {
  const [interval, setInterval] = useState<Interval>("monthly");
  const [equipmentCount, setEquipmentCount] = useState("");
  const [catalogue, setCatalogue] = useState<PublicCatalogue | null>(initialCatalogue);
  const [loading, setLoading] = useState(!initialCatalogue);

  useEffect(() => {
    let disposed = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    void requestPublicCatalogue(controller.signal).then(data => {
      if (disposed) return;
      if (data) setCatalogue(data);   // a failed check never replaces plans the page already has
      setLoading(false);
    }).finally(() => clearTimeout(timeout));
    return () => { disposed = true; clearTimeout(timeout); controller.abort(); };
  }, []);

  if (loading) return <p role="status" className={styles.notice}>Loading current subscription plans…</p>;
  if (!catalogue) return (
    <div className={`price-card ${styles.notice}`}>
      <h2>Plans temporarily unavailable</h2>
      <p>Contact us for current pricing and pilot availability.</p>
      <div className="route-actions"><Link className="button" href="/contact">Enquire about Asset Tap</Link></div>
    </div>
  );

  const annual = interval === "annual";
  const test = catalogue.mode === "test";
  const enquiry = catalogue.mode === "enquiry";
  const count = Number(equipmentCount);
  const hasCount = equipmentCount !== "";
  const validCount = Number.isSafeInteger(count) && count > 0;
  const smallestFit = findEquipmentPlan(catalogue.plans, count);
  const fullPlan = catalogue.plans.find(plan => plan.key === "business");
  const comparisonPlan = catalogue.plans.find(plan => plan.key === "professional")
    ?? catalogue.plans.find(plan => plan.key === "starter");
  const comparisonCapacity = comparisonPlan?.active_assets_per_facility;
  const comparisonFeatures = new Set(comparisonPlan?.features.filter(feature => feature.release_status === "enabled").map(feature => feature.key));
  const addedFeatures = fullPlan?.features.filter(feature => feature.release_status === "enabled" && !comparisonFeatures.has(feature.key)) ?? [];
  const higherCapacity = fullPlan && typeof comparisonCapacity === "number"
    && (fullPlan.active_assets_per_facility === null || fullPlan.active_assets_per_facility > comparisonCapacity);
  const highlightFullPlan = comparisonPlan && (higherCapacity || addedFeatures.length > 0);
  const comparisonAmount = comparisonPlan ? (annual ? comparisonPlan.annual_cents : comparisonPlan.monthly_cents) : 0;

  return (
    <>
      <div className={styles.toolbar}>
        <div>
          <div role="group" aria-label="Billing interval" className={styles.intervals}>
            <button type="button" className={annual ? "button button-outline" : "button"} aria-pressed={!annual} onClick={() => setInterval("monthly")}>Monthly</button>
            <button type="button" className={annual ? "button" : "button button-outline"} aria-pressed={annual} onClick={() => setInterval("annual")}>Annual</button>
          </div>
          <p className={styles.tax}>Prices in AUD {catalogue.tax === "exclusive" ? "excluding GST" : "including GST"}.</p>
        </div>
        <div className={styles.count}>
          <label htmlFor="equipment-count">Items you share at one facility</label>
          <input id="equipment-count" type="number" min="1" step="1" inputMode="numeric" placeholder="e.g. 30"
            value={equipmentCount} onChange={event => setEquipmentCount(event.target.value)}
            aria-invalid={hasCount && !validCount ? true : undefined} aria-describedby="plan-fit-result" />
        </div>
        <p id="plan-fit-result" className={styles.fitResult} aria-live="polite" aria-atomic="true">
          {!hasCount ? "Enter your equipment count to find a plan that fits."
            : !validCount ? "Enter a whole number of items, starting at 1."
            : smallestFit ? <><a href={`#plan-${smallestFit.key}`}>{smallestFit.name}</a> is the smallest listed plan that fits {formatCount(count)} {count === 1 ? "item" : "items"}.</>
            : <>That’s more than the listed plans cover. <Link href="/contact#multi-site">Ask us about a quote</Link>.</>}
        </p>
      </div>
      {test && <p className={styles.mode}>Test environment. No real charges.</p>}
      {enquiry && <p className={styles.mode}>Online subscriptions are unavailable. Enquire about a plan to get started.</p>}
      <div className={styles.grid}>
        {catalogue.plans.map(plan => {
          const subject = encodeURIComponent(`Asset Tap enquiry — ${plan.name} — ${interval}`);
          const fit = plan.key === smallestFit?.key;
          const featured = highlightFullPlan && plan.key === fullPlan?.key;
          const amount = annual ? plan.annual_cents : plan.monthly_cents;
          const available = !enquiry && plan.billing_available === true;
          const button = fit || (featured && !smallestFit) ? "button" : "button button-outline";

          return (
            <article id={`plan-${plan.key}`} tabIndex={-1} aria-labelledby={`plan-title-${plan.key}`}
              className={`price-card ${styles.plan}${featured ? ` ${styles.featured}` : ""}${fit ? " price-card-fit" : ""}`} key={plan.key}>
              <h2 id={`plan-title-${plan.key}`}>{plan.name}</h2>
              {fit && <p className="plan-fit-label">Fits your equipment count</p>}
              <div className={styles.amount}>
                <p className="price"><strong>{money(amount)}</strong> per facility / {annual ? "year" : "month"}</p>
                {annual && <p>{money(plan.annual_cents / 12)} per month equivalent</p>}
                <p>{plan.setup_fee_cents ? `${money(plan.setup_fee_cents)} one-off setup fee` : "No setup fee"}</p>
              </div>
              {featured && comparisonPlan && (
                <div className={styles.planValue}>
                  <h3>What {plan.name} adds</h3>
                  <p>Compared with {comparisonPlan.name}</p>
                  <ul>
                    {higherCapacity && <li>{capacityLabel(plan)}, up from {formatCount(comparisonCapacity)}.</li>}
                    {addedFeatures.slice(0, 3).map(feature => <li key={feature.key}>{feature.name}</li>)}
                  </ul>
                  {amount > comparisonAmount && <p className={styles.priceDifference}>{money(amount - comparisonAmount)} more per facility / {annual ? "year" : "month"} in subscription fees.</p>}
                </div>
              )}
              <ul className={styles.features}>
                <li><strong>{capacityLabel(plan)}</strong></li>
                <li>Unlimited staff</li>
                {plan.features.map(feature => <li key={feature.key}>{feature.name}{feature.release_status === "enabled" ? "" : " — not yet available"}</li>)}
              </ul>
              {!available
                ? <a className={button} href={`mailto:${contactEmail}?subject=${subject}`}>Enquire about {plan.name}</a>
                : <Link className={button} href={signupHref(plan.key, interval)}>{test ? "Choose (test)" : "Choose"} {plan.name}</Link>}
            </article>
          );
        })}
      </div>
      {!enquiry && catalogue.plans.some(plan => plan.billing_available) && <p className={styles.journey}>You’ll verify your manager account and set up your facility before confirming payment.</p>}
    </>
  );
}
