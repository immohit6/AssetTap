import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pricing preview",
  description: "Compare proposed affordable AssetTap plans for shared equipment in aged care.",
};

// Preview only. Replace with the canonical billing registry before release.
// Stable internal plan keys match the commercial programme handoff.
const previewPlans = [
  { key: "starter", name: "Essential", assets: 10, monthlyCents: 990, annualCents: 9900, description: "Small teams and individual wards", planned: [] },
  { key: "professional", name: "Standard", assets: 30, monthlyCents: 1990, annualCents: 19900, description: "Typical care facilities", planned: ["Bulk registration and QR printing"] },
  { key: "business", name: "Plus", assets: 100, monthlyCents: 3990, annualCents: 39900, description: "Larger shared-equipment inventories", planned: ["Bulk registration and QR printing", "NFC staff sign-in and advanced analytics"] },
] as const;

const aud = new Intl.NumberFormat("en-AU", {
  style: "currency", currency: "AUD", currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const money = (cents: number) => aud.format(cents / 100);

const common = [
  "Unlimited staff (proposed)",
  "QR equipment collection and return",
  "Equipment exchange and fault reporting",
  "Manager equipment board and history",
];

const faqs = [
  ["What happens if we reach our asset limit?", "The proposed paid plans will allow existing equipment workflows to continue. New asset registration will require an upgrade or the retirement of an unused asset. Historical records will be preserved."],
  ["Can we pay or start a paid subscription today?", "Not yet. These prices are a commercial preview. Contact us to discuss pilot access; online checkout and automatic renewal are not enabled by this page."],
  ["What happens if a renewal payment fails?", "The planned billing system will notify the authorised billing contact and provide a grace period. Core staff collection and return workflows will continue under the proposed aged-care safety policy; growth and premium access may be restricted."],
  ["Do staff need their own paid account?", "No per-staff charge is proposed. Staff use the equipment QR workflow or shared kiosk with the facility's supported credentials."],
  ["Can we manage several facilities?", "Contact us for an organisation-wide quote. Multi-site billing and per-facility entitlements must be validated before commercial release."],
  ["Are labels and NFC hardware included?", "Physical labels, readers and other hardware would be quoted separately. Premium features marked planned are not included until released."],
] as const;

export default function Page() {
  return (
    <section className="pricing landing-detail" aria-labelledby="pricing-title">
      <div className="wrap">
        <p className="kicker">Commercial pricing preview</p>
        <h1 className="page-title" id="pricing-title">Track more. Spend less.</h1>
        <p className="section-intro">
          Affordable equipment accountability for Australian care homes, starting at {money(previewPlans[0].monthlyCents)} per facility per month.
          Proposed pricing only; online payments are not enabled.
        </p>
        <div className="price-options" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 245px), 1fr))", maxWidth: "none" }}>
          {previewPlans.map((plan) => (
            <article className={plan.key === "professional" ? "price-card price-card-annual" : "price-card"} key={plan.key}>
              <h2>{plan.name}</h2>
              <p>{plan.description}</p>
              <p className="price"><strong>{money(plan.monthlyCents)}</strong> per facility / month</p>
              <p><strong>{money(plan.annualCents)} / year</strong> · save {money(plan.monthlyCents * 12 - plan.annualCents)} annually</p>
              <p style={{ marginTop: 16 }}><strong>Up to {plan.assets} active assets</strong></p>
              <ul style={{ paddingInlineStart: 20, lineHeight: 1.65, fontSize: 14 }}>
                {common.map((feature) => <li key={feature}>{feature}</li>)}
                {plan.planned.map((feature) => <li key={feature}>{feature} (planned)</li>)}
              </ul>
              <Link className="button button-outline" href="/contact" aria-label={`Enquire about the ${plan.name} plan`}>Enquire about {plan.name}</Link>
            </article>
          ))}
        </div>
        <div className="pricing-notes">
          <p>AUD, proposed prices excluding GST. Final tax treatment, trial and contract terms subject to approval.</p>
          <p>Hardware and optional onboarding quoted separately.</p>
        </div>
        <div className="route-actions">
          <Link className="button" href="/contact">Ask about the pilot</Link>
          <Link className="text-link" href="/contact#multi-site">Request a multi-site quote</Link>
        </div>
        <section aria-labelledby="pricing-faq" style={{ marginTop: 48, maxWidth: 780 }}>
          <h2 id="pricing-faq">Pricing questions</h2>
          {faqs.map(([question, answer]) => (
            <details key={question} style={{ paddingBlock: 14, borderBottom: "1px solid var(--line)" }}>
              <summary style={{ cursor: "pointer", fontWeight: 650 }}>{question}</summary>
              <p style={{ marginTop: 10 }}>{answer}</p>
            </details>
          ))}
        </section>
      </div>
    </section>
  );
}
