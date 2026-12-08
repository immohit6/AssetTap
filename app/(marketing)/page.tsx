import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";
import ShiftWalkthrough from "./ShiftWalkthrough";

export const metadata: Metadata = {
  title: { absolute: "AssetTap | Equipment tracking for Australian aged care" },
};

export default async function Home() {
  const settings = await getSiteSettings();
  return (
    <>
      <section className="wrap hero" aria-labelledby="hero-title">
        <div>
          <p className="kicker">Equipment tracking for Australian aged care</p>
          <h1 id="hero-title">{settings.heroHeadline}<br /><em>{settings.heroAccent}</em></h1>
          <p className="lead">{settings.heroCopy}</p>
          <div className="hero-links">
            <Link className="button" href="/contact">Contact us <span className="arrow" aria-hidden="true">→</span></Link>
            <Link className="text-link" href="#shift-example">See a shift in action</Link>
          </div>
        </div>
        <figure className="photo">
          <Image
            src="/assettap-care-station.jpg"
            width={1050}
            height={1312}
            sizes="(max-width: 760px) 100vw, (max-width: 1332px) 50vw, 565px"
            loading="eager"
            fetchPriority="high"
            alt="An aged-care worker holds her phone near the QR label on a two-way radio."
          />
          <figcaption className="photo-caption">
            <span className="tick" aria-hidden="true">✓</span>
            <span><strong>Ward radio collected</strong><small>Example staff confirmation</small></span>
          </figcaption>
        </figure>
      </section>

      <ShiftWalkthrough />

      <section className="workflow" aria-labelledby="start-heading">
        <div className="wrap">
          <h2 id="start-heading">Built for the shift handover.</h2>
          <div className="steps">
            <Link className="step route-card" href="/how-it-works"><h3>How it works <span aria-hidden="true">→</span></h3><p>See how staff scan, collect and return equipment.</p></Link>
            <Link className="step route-card" href="/for-managers"><h3>For managers <span aria-hidden="true">→</span></h3><p>See who has each item and what needs attention.</p></Link>
            <Link className="step route-card" href="/pricing"><h3>Pricing <span aria-hidden="true">→</span></h3><p>Compare monthly and annual plans by active asset allowance.</p></Link>
          </div>
        </div>
      </section>
      <section className="wrap site-contact" aria-labelledby="home-contact-title">
        <div>
          <h2 id="home-contact-title">Try AssetTap at your care home.</h2>
          <p>Tell us what your team needs to track, compare the proposed plans and ask us about pilot access.</p>
        </div>
        <Link className="button button-peach" href="/contact">Contact us <span className="arrow" aria-hidden="true">→</span></Link>
      </section>
    </>
  );
}
