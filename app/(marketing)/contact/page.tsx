import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";
import { Arrow } from "../site-ui";

export const metadata: Metadata = {
  title: "Contact us",
  description: "Ask about AssetTap for your hospital or aged care facility, or request a quote for several sites.",
};

export default async function Page() {
  const { contactEmail } = await getSiteSettings();
  return (
    <section className="page-hero" aria-labelledby="contact-title">
      <div className="wrap">
        <p className="eyebrow">Get in touch</p>
        <h1 className="page-title" id="contact-title">Contact us</h1>
        <p className="lead">
          Tell us about your healthcare facility and the equipment your team needs to track. We can talk through how
          AssetTap would fit into your shifts and answer questions about getting started.
        </p>
        <div className="contact-grid">
          <article className="contact-card">
            <h2>Ask for a demo</h2>
            <p>See collection, handover and return for the kind of equipment your facility shares.</p>
            <a className="text-link" href={`mailto:${contactEmail}?subject=AssetTap%20demo%20request`}>Request a demo<Arrow /></a>
          </article>
          <article className="contact-card">
            <h2>General enquiries</h2>
            <p>Questions about plans, setup or how AssetTap works on your wards.</p>
            <a className="text-link" href={`mailto:${contactEmail}?subject=AssetTap%20enquiry`}>{contactEmail}</a>
          </article>
          <article className="contact-card" id="multi-site">
            <h2>Multi-site quotes</h2>
            <p>Include the number of facilities and roughly how many items each site shares.</p>
            <a className="text-link" href={`mailto:${contactEmail}?subject=AssetTap%20multi-site%20quote`}>Email us for a quote<Arrow /></a>
          </article>
        </div>
        <div className="hero-actions"><Link className="text-link" href="/pricing">View pricing</Link></div>
      </div>
    </section>
  );
}
