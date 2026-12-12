import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/site-settings";
import { HomeStory } from "./HomeStory";
import SampleShift from "./SampleShift";
import { Arrow, Check, ShiftRibbon } from "./site-ui";

export const metadata: Metadata = {
  title: { absolute: "AssetTap | Equipment tracking for hospitals and aged care" },
};

const proof = [
  "No app for staff to install",
  "Scan a QR label or use a shared tablet",
  "No resident information stored",
];

const audiences = [
  { href: "/how-it-works", tag: "For staff", title: "Scan. Collect. Return.", text: "Use the camera you already carry, or the shared tablet on the ward. Sign in with your Employee ID and PIN and you are done in seconds." },
  { href: "/for-managers", tag: "For managers", title: "See what is out and who has it.", text: "One live board for what is available, overdue or waiting on a repair, with the history behind every item." },
  { href: "/pricing", tag: "For organisations", title: "Pick a plan that fits.", text: "Enter how many items each facility shares and see the plan that fits, with the price shown before you sign up." },
] as const;

export default async function Home() {
  const settings = await getSiteSettings();
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="wrap hero-grid">
          <div className="hero-copy">
            <p className="eyebrow"><span aria-hidden="true" className="eyebrow-dot" />For Australian hospitals and aged care</p>
            <h1 id="hero-title">{settings.heroHeadline} <em>{settings.heroAccent}</em></h1>
            <p className="lead">{settings.heroCopy}</p>
            <div className="hero-actions">
              <Link className="button" href="#shift-example">Try a sample shift<Arrow /></Link>
              <Link className="text-link" href="/pricing">See pricing</Link>
            </div>
            <ul className="proof" role="list">
              {proof.map((line) => <li key={line}><Check />{line}</li>)}
            </ul>
          </div>
          <figure className="hero-art">
            <div className="arch">
              <Image
                src="/assettap-care-station.jpg"
                width={1050}
                height={1312}
                sizes="(max-width: 860px) 88vw, 520px"
                priority
                alt="A healthcare worker holds a phone near the QR label on a two-way radio."
              />
            </div>
            <div className="float float-confirm">
              <span className="float-tick" aria-hidden="true">✓</span>
              <div><b>Ward radio collected</b><small>Due back 3:00 pm</small></div>
            </div>
            <div className="float float-board">
              <small>Live board</small>
              <b>Ward radio 03</b>
              <span>Held by Alex M.</span>
            </div>
            <figcaption>Fictional example</figcaption>
          </figure>
        </div>
        <div className="wrap">
          <ShiftRibbon
            markers={[{ at: 15 * 60 + 5, label: "Handover", tone: "overdue" }]}
            label={<><strong>Every shift ends in a handover.</strong> Example AM, PM and Night shifts, with a 15 minute overlap where one team passes equipment to the next.</>}
          />
        </div>
      </section>

      <HomeStory />
      <SampleShift />

      <section className="audiences" aria-labelledby="audiences-title">
        <div className="wrap">
          <header className="section-head section-head-center">
            <p className="eyebrow">Built for the whole ward</p>
            <h2 id="audiences-title">One system, <em>three ways in.</em></h2>
          </header>
          <div className="audience-grid">
            {audiences.map(({ href, tag, title, text }) => (
              <Link className="audience" href={href} key={href}>
                <span className="audience-tag">{tag}</span>
                <h3>{title}</h3>
                <p>{text}</p>
                <span className="audience-go">Read more<Arrow /></span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="closing" aria-labelledby="home-contact-title">
        <div className="wrap closing-inner">
          <div>
            <h2 id="home-contact-title">Try AssetTap <em>at your facility.</em></h2>
            <p>Tell us what your hospital or aged care team shares. We’ll walk you through collection, handover and return for your facility.</p>
          </div>
          <div className="closing-actions">
            <Link className="button button-light" href="/contact">Ask for a demo<Arrow /></Link>
            <Link className="text-link text-link-light" href="/pricing">See pricing</Link>
          </div>
        </div>
      </section>
    </>
  );
}
