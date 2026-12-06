import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";
import PlanComparison from "./PlanComparison";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Compare affordable AssetTap plans for shared equipment in Australian aged care.",
};

const faqs = [
  ["What happens if we reach our asset limit?", "The proposed paid plans will allow existing equipment workflows to continue. New asset registration will require an upgrade or the retirement of an unused asset. Historical records will be preserved."],
  ["How do we subscribe?", "If trial signup is available, choose your plan, verify your manager account and set up your facility. Paid subscriptions are managed by an authorised billing owner after onboarding, when checkout is enabled. Contact us if signup or payment is unavailable."],
  ["Is there a free trial?", "When trial signup is available, the current trial duration and card requirements are shown with the plans. Your trial starts after verified account registration and facility setup, subject to eligibility and terms."],
  ["Will subscriptions renew automatically?", "Automatic monthly and annual renewal is planned, subject to the customer's agreement and the final subscription terms. Authorised billing contacts will be able to manage renewal and cancellation once billing is released."],
  ["What happens if a renewal payment fails?", "The planned system will notify the authorised billing contact and allow a grace period. Growth and premium access may be restricted while essential staff equipment operations continue under the proposed aged-care safety policy."],
  ["Do staff need their own paid account?", "No per-staff charge is proposed. Staff use the equipment QR workflow or shared kiosk with the facility's supported credentials."],
  ["Can we manage several facilities?", "Contact us for an organisation-wide quote. Multi-site billing and per-facility entitlements must be validated before commercial release."],
  ["Are labels and NFC hardware included?", "Physical labels, readers and other hardware would be quoted separately. Premium features marked planned are not included until released."],
] as const;

export default async function Page() {
  const { contactEmail } = await getSiteSettings();
  return (
    <section className="pricing landing-detail" aria-labelledby="pricing-title">
      <div className="wrap">
        <p className="kicker">Subscription plans</p>
        <h1 className="page-title" id="pricing-title">Track more. Spend less.</h1>
        <p className="section-intro">
          Compare plans for Australian care homes, sized around the shared equipment your team uses.
        </p>
        <PlanComparison contactEmail={contactEmail} />
        <div className="pricing-notes">
          <p>Final contract terms and tax treatment are subject to approval. Confirm the terms before subscribing.</p>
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
