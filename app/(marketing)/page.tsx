import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";
import ShiftWalkthrough from "./ShiftWalkthrough";

export const metadata: Metadata = {
  title: { absolute: "AssetTap | Equipment tracking for hospitals and aged care" },
};

export default async function Home() {
  const settings = await getSiteSettings();
  return (
    <>
      <section className="wrap hero home-hero" aria-labelledby="hero-title">
        <div>
          <p className="kicker">Equipment tracking for hospitals and aged care</p>
          <h1 id="hero-title">{settings.heroHeadline}<br /><em>{settings.heroAccent}</em></h1>
          <p className="lead">{settings.heroCopy}</p>
          <div className="hero-links">
            <Link className="button" href="#shift-example">Try a sample shift <span className="home-arrow" aria-hidden="true" /></Link>
            <Link className="button button-outline" href="/contact">Contact us</Link>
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
            alt="A healthcare worker holds a phone near the QR label on a two-way radio."
          />
          <figcaption className="photo-caption">
            <span className="tick" aria-hidden="true">✓</span>
            <span><strong>Ward radio collected</strong><small>Example staff confirmation</small></span>
          </figcaption>
        </figure>
      </section>

      <ShiftWalkthrough />

      <section className="workflow home-explore" aria-labelledby="start-heading">
        <div className="wrap">
          <h2 id="start-heading">Built for the shift handover.</h2>
          <div className="steps">
            <Link className="step route-card" href="/how-it-works"><h3>How staff use it <span className="home-arrow" aria-hidden="true" /></h3><p>Scan the QR label with a phone or use a shared tablet to collect and return equipment.</p></Link>
            <Link className="step route-card" href="/for-managers"><h3>What managers see <span className="home-arrow" aria-hidden="true" /></h3><p>Check who has an item, when it’s due back and what needs attention before handover.</p></Link>
            <Link className="step route-card" href="/pricing"><h3>Find a plan that fits <span className="home-arrow" aria-hidden="true" /></h3><p>Enter how many items you share at one facility, then compare monthly and annual prices.</p></Link>
          </div>
        </div>
      </section>
      <section className="wrap site-contact" aria-labelledby="home-contact-title">
        <div>
          <h2 id="home-contact-title">Try AssetTap at your facility.</h2>
          <p>Tell us what your hospital or aged care team needs to track and ask us about pilot access.</p>
        </div>
        <Link className="button button-peach" href="/contact">Ask about pilot access <span className="home-arrow" aria-hidden="true" /></Link>
      </section>
    </>
  );
}
