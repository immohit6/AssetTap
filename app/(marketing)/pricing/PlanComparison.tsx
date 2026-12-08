"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { requestPublicCatalogue, signupHref, type PublicCatalogue } from "./publicCatalogue";

const format = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", currencyDisplay: "narrowSymbol" });
const money = (cents: number) => format.format(cents / 100);

export default function PlanComparison({ contactEmail }: { contactEmail: string }) {
  const [annual, setAnnual] = useState(false);
  const [equipmentCount, setEquipmentCount] = useState("");
  const [catalogue, setCatalogue] = useState<PublicCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let disposed = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    void requestPublicCatalogue(controller.signal).then(data => {
      if (disposed) return;
      setCatalogue(data);
      setLoading(false);
    }).finally(() => clearTimeout(timeout));
    return () => { disposed = true; clearTimeout(timeout); controller.abort(); };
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
  const count = Number(equipmentCount);
  const validCount = Number.isSafeInteger(count) && count > 0;
  const smallestFit = validCount
    ? catalogue.plans.reduce<PublicCatalogue["plans"][number] | undefined>((best, plan) => {
      const capacity = plan.active_assets_per_facility;
      return capacity >= count && (!best || capacity < best.active_assets_per_facility) ? plan : best;
    }, undefined)
    : undefined;
  return (
    <>
      <p role="status" style={{ marginTop: 24 }}>
        {test ? "Test environment — no real charges. " : catalogue.mode === "enquiry" ? "Online payment is not enabled. " : ""}
        Create and verify a manager account, set up your facility, then complete payment to open your account.
      </p>
      <div role="group" aria-label="Billing interval" className="route-actions">
        <button type="button" className={annual ? "button button-outline" : "button"} aria-pressed={!annual} onClick={() => setAnnual(false)}>Monthly</button>
        <button type="button" className={annual ? "button" : "button button-outline"} aria-pressed={annual} onClick={() => setAnnual(true)}>Annual</button>
      </div>
      <p role="status" style={{ marginTop: 12 }}>{annual ? "Annual billing selected. Monthly equivalents are rounded; the full yearly amount is billed." : "Monthly billing selected."} Prices in AUD {catalogue.tax === "exclusive" ? "excluding GST" : "including GST"}.</p>
      <div className="plan-fit">
        <div>
          <label htmlFor="equipment-count">How many items do you share at one facility?</label>
          <input id="equipment-count" type="number" min="1" step="1" inputMode="numeric" placeholder="e.g. 30"
            value={equipmentCount} onChange={event => setEquipmentCount(event.target.value)}
            aria-invalid={equipmentCount !== "" && !validCount ? true : undefined} aria-describedby="plan-fit-result" />
        </div>
        <p id="plan-fit-result" aria-live="polite" aria-atomic="true">
          {!equipmentCount ? "Enter a count to find the smallest listed plan with room for your equipment."
            : !validCount ? "Enter a whole number of items, starting at 1."
            : smallestFit ? <><strong>{smallestFit.name}</strong> is the smallest listed plan that fits {count.toLocaleString("en-AU")} {count === 1 ? "item" : "items"} at one facility. Compare the features below.</>
            : <>That’s more than the listed plans cover at one facility. <Link href="/contact#multi-site">Ask us about a quote</Link>.</>}
        </p>
      </div>
      <div className="price-options" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 245px), 1fr))", maxWidth: "none" }}>
        {catalogue.plans.map(plan => {
          const subject = encodeURIComponent(`AssetTap enquiry — ${plan.name} — ${interval}`);
          const savings = plan.monthly_cents * 12 - plan.annual_cents;
          return (
            <article className={`price-card ${plan.key === "professional" ? "price-card-annual" : ""} ${plan.key === smallestFit?.key ? "price-card-fit" : ""}`} key={plan.key} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <h2>{plan.name}</h2>
              {plan.key === smallestFit?.key && <p className="plan-fit-label">Fits your equipment count</p>}
              <p className="price"><strong>{money(annual ? plan.annual_cents / 12 : plan.monthly_cents)}</strong> per facility / month{annual ? " (equivalent)" : ""}</p>
              <p>{annual ? `${money(plan.annual_cents)} billed yearly${savings > 0 ? ` · save ${money(savings)}` : ""}` : `${money(plan.monthly_cents)} billed monthly`}</p>
              <p><b>Up to {plan.active_assets_per_facility} active assets per facility</b></p>
              <ul style={{ paddingInlineStart: 20, lineHeight: 1.65, fontSize: 14, margin: 0 }}>
                <li>Unlimited staff</li>
                {plan.features.map(feature => <li key={feature.key}>{feature.name}{feature.release_status === "enabled" ? "" : " — not yet available"}</li>)}
              </ul>
              <Link style={{ marginTop: "auto" }} className={plan.key === "professional" ? "button" : "button button-outline"} href={signupHref(plan.key, interval)}>{test ? "Choose (test)" : "Choose"} {plan.name}</Link>
              <a className="text-link" href={`mailto:${contactEmail}?subject=${subject}`}>Enquire about {plan.name}</a>
            </article>
          );
        })}
      </div>
      <p style={{ marginTop: 12, fontSize: 14 }}>Choosing a plan is not a purchase. You must complete account verification and facility setup. Any paid subscription is managed separately by an authorised billing owner. <Link className="text-link" href="/contact">Contact us</Link>.</p>
    </>
  );
}
