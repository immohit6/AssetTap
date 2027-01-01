import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";

export const metadata: Metadata = {
  title: "Contact us",
  description: "Ask about Asset Tap for your hospital or aged care facility, or request a quote for several sites.",
};

export default async function Page() {
  const { contactEmail } = await getSiteSettings();
  return (
    <section className="wrap story-page" aria-labelledby="contact-title">
      <h1 className="page-title" id="contact-title">Contact us</h1>
      <p className="section-intro">
        Tell us about your healthcare facility and the equipment your team needs to track. We can talk through how
        Asset Tap would fit into your shifts and answer questions about getting started.
      </p>
      <div className="steps contact-options">
        <article className="step">
          <h2>General enquiries</h2>
          <a className="text-link" href={`mailto:${contactEmail}?subject=Asset%20Tap%20enquiry`}>{contactEmail}</a>
        </article>
        <article className="step" id="multi-site">
          <h2>Multi-site quotes</h2>
          <p>Include the number of facilities and roughly how many items each site shares.</p>
          <a className="text-link" href={`mailto:${contactEmail}?subject=Asset%20Tap%20multi-site%20quote`}>Email us for a quote</a>
        </article>
      </div>
      <div className="route-actions"><Link className="text-link" href="/pricing">View pricing</Link></div>
    </section>
  );
}
