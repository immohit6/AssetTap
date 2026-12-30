import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";
import { buildPublicCataloguePayload } from "@/lib/billing/public-catalogue-server";
import { parsePublicCatalogue } from "@/lib/billing/public-catalogue";
import PlanComparison from "./PlanComparison";
import styles from "./pricing.module.css";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Compare Asset Tap plans for tracking shared equipment in Australian hospitals and aged care.",
};

// The plans are built on the server and arrive in the page, so prices show straight away. The page is rebuilt at most every 10 seconds,
// and the browser also checks quietly after it loads, so a newly published price still reaches visitors within about ten seconds.
export const revalidate = 10;

const faqs = [
  ["What happens if we reach our equipment limit?", "You can keep using the equipment you’ve already added. To add more, move to a plan with a higher limit or retire an item you no longer use."],
  ["How do we subscribe?", "When online subscriptions are available, choose a plan, verify your manager account and set up your facility. You’ll see your payment details before you confirm."],
  ["Can we see it before subscribing?", "Asset Tap does not offer free trials. Contact us to ask about a demonstration or pilot for your facility."],
  ["Do staff need a paid account?", "Staff use the QR label or shared tablet to sign in with their staff details. Billing is managed by your organisation."],
  ["Can we manage several facilities?", "Contact us for an organisation-wide quote."],
  ["What do we need for QR labels?", "Print the QR labels from Asset Tap on your own printer and attach them to your shared equipment. Asset Tap does not sell hardware."],
] as const;

export default async function Page() {
  const [{ contactEmail }, payload] = await Promise.all([getSiteSettings(), buildPublicCataloguePayload().catch(() => null)]);
  // Same validation the browser applies to /api/plans. If it fails, the page falls back to loading the plans in the browser as before.
  const initialCatalogue = payload ? parsePublicCatalogue(JSON.parse(JSON.stringify(payload))) : null;
  return (
    <section className="pricing landing-detail" aria-labelledby="pricing-title">
      <div className="wrap">
        <p className="kicker">Subscription plans</p>
        <h1 className="page-title" id="pricing-title">Plans for your facility</h1>
        <p className="section-intro">
          Compare plans for hospitals and aged care, sized around the shared equipment your team uses.
        </p>
        <PlanComparison contactEmail={contactEmail} initialCatalogue={initialCatalogue} />
        <div className="route-actions">
          <Link className="text-link" href="/#shift-example">Try a sample shift</Link>
          <Link className="text-link" href="/contact#multi-site">Request a multi-site quote</Link>
        </div>
        <section className={styles.faq} aria-labelledby="pricing-faq">
          <h2 id="pricing-faq">Pricing questions</h2>
          {faqs.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </section>
      </div>
    </section>
  );
}
