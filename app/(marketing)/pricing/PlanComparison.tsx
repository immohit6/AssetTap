"use client";

import { useState } from "react";
import Link from "next/link";

// Display-only catalogue for the draft website. Replace this with the public
// projection of the canonical billing registry before enabling checkout.
const plans = [
  { key: "starter", name: "Essential", assets: 10, monthlyCents: 990, annualCents: 9900, description: "Small teams and individual wards", planned: [] },
  { key: "professional", name: "Standard", assets: 30, monthlyCents: 1990, annualCents: 19900, description: "Typical care facilities", planned: ["Bulk registration and QR printing"] },
  { key: "business", name: "Plus", assets: 100, monthlyCents: 3990, annualCents: 39900, description: "Larger equipment inventories", planned: ["Bulk registration and QR printing", "NFC staff sign-in", "Advanced analytics"] },
] as const;

const format = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", currencyDisplay: "narrowSymbol" });
const money = (cents: number) => format.format(cents / 100);
const core = ["Unlimited staff (proposed)", "QR collection and return", "Equipment exchange and fault reporting", "Manager equipment board and history"];

export default function PlanComparison({ contactEmail }: { contactEmail: string }) {
  const [annual, setAnnual] = useState(false);
  return (
    <>
      <div role="group" aria-label="Billing interval" className="route-actions">
        <button type="button" className={annual ? "button button-outline" : "button"} aria-pressed={!annual} onClick={() => setAnnual(false)}>Monthly</button>
        <button type="button" className={annual ? "button" : "button button-outline"} aria-pressed={annual} onClick={() => setAnnual(true)}>Annual · save about 17%</button>
      </div>
      <p role="status" style={{ marginTop: 12 }}>{annual ? "Annual billing selected. Monthly equivalents are rounded; the full yearly amount is billed." : "Monthly billing selected."}</p>
      <div className="price-options" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 245px), 1fr))", maxWidth: "none" }}>
        {plans.map((plan) => {
          const subject = encodeURIComponent(`AssetTap pilot enquiry — ${plan.name} — ${annual ? "annual" : "monthly"}`);
          const body = encodeURIComponent("Facility name:\nNumber of facilities:\nApproximate number of active assets per facility:\nContact name:\nQuestions:\n");
          return (
            <article className={plan.key === "professional" ? "price-card price-card-annual" : "price-card"} key={plan.key} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <h2>{plan.name}</h2>
              <p>{plan.description}</p>
              <p className="price"><strong>{money(annual ? plan.annualCents / 12 : plan.monthlyCents)}</strong> per facility / month{annual ? " (equivalent)" : ""}</p>
              <p>{annual ? `${money(plan.annualCents)} billed yearly · save ${money(plan.monthlyCents * 12 - plan.annualCents)}` : `${money(plan.monthlyCents)} billed monthly`}</p>
              <p style={{ marginTop: 6 }}><b>Up to {plan.assets} active assets</b></p>
              <ul style={{ paddingInlineStart: 20, lineHeight: 1.65, fontSize: 14, margin: 0 }}>
                {core.map((feature) => <li key={feature}>{feature}</li>)}
                {plan.planned.map((feature) => <li key={feature}>{feature} (planned)</li>)}
              </ul>
              <a style={{ marginTop: "auto" }} className={plan.key === "professional" ? "button" : "button button-outline"} href={`mailto:${contactEmail}?subject=${subject}&body=${body}`}>Enquire about {plan.name}</a>
            </article>
          );
        })}
      </div>
      <p style={{ marginTop: 12, fontSize: 14 }}>Enquiries open your email app with the selected plan and billing interval. No payment or subscription is started. <Link className="text-link" href="/contact">Other ways to contact us</Link>.</p>
    </>
  );
}
