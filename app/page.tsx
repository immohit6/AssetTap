import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { CONTACT_EMAIL, SITE_NAME, TAGLINE } from "@/lib/site";
import "./marketing.css";

export const metadata: Metadata = {
  title: { absolute: "AssetTap | Equipment tracking for Australian aged care" },
};

const steps = [
  {
    title: "Scan",
    icon: null,
    text: "Scan the QR label with a phone camera, or select the item on the shared ward tablet.",
  },
  {
    title: "Collect",
    icon: "✓",
    text: "Enter your staff sign-in code and tap Collect. AssetTap records who took the item and when.",
  },
  {
    title: "Return",
    icon: "↶",
    text: "Scan or select the item again and tap Return. You can report a fault from the same screen.",
  },
];

const boardExample = [
  { item: "Ward phone", holder: null, status: "Available", tone: "available" },
  { item: "Ward radio", holder: "Sam R.", status: "Checked out", tone: "out" },
  { item: "Medication room key", holder: "Jo M.", status: "Overdue", tone: "overdue" },
];

const pricing = { monthly: 129, annual: 1290 };
const formatAud = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
const annualSavings = pricing.monthly * 12 - pricing.annual;

function Brand() {
  return (
    <a className="brand" href="#top" aria-label={`${SITE_NAME} home`}>
      <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
      {SITE_NAME}
    </a>
  );
}

export default function Home() {
  const pilotEmail = CONTACT_EMAIL.endsWith(".example") ? null : CONTACT_EMAIL;

  return (
    <div className="marketing" id="top">
      <a className="skip" href="#main">Skip to content</a>
      <header className="header">
        <div className="wrap header-inner">
          <Brand />
          <nav className="nav" aria-label="Main navigation">
            <a href="#how-it-works">How it works</a>
            <a href="#for-managers">For managers</a>
            <a href="#pricing">Pricing</a>
          </nav>
          <Link className="button button-outline" href="/login">Manager log in</Link>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="wrap hero" aria-labelledby="hero-title">
          <div>
            <p className="kicker">Equipment tracking for Australian aged care</p>
            <h1 id="hero-title">Know who<br />has what, on<br /><em>every shift.</em></h1>
            <p className="lead">
              Track who has the ward phone, radio or medication room key. Staff scan to collect and return
              equipment, and managers can see who has it.
            </p>
            <div className="hero-links">
              <a className="button" href="#pilot">
                Ask about the pilot <span className="arrow" aria-hidden="true">↓</span>
              </a>
              <a className="text-link" href="#how-it-works">See how it works</a>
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

        <section className="workflow" id="how-it-works" aria-labelledby="workflow-title">
          <div className="wrap">
            <p className="kicker">How it works</p>
            <h2 id="workflow-title">{TAGLINE}</h2>
            <p className="section-intro">Use a phone camera or the shared ward tablet. There’s no app for staff to install.</p>
            <ol className="steps" role="list">
              {steps.map(({ title, icon, text }) => (
                <li className="step" key={title}>
                  <span className="step-icon" aria-hidden="true">{icon ?? <span className="qr" />}</span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="wrap managers" id="for-managers" aria-labelledby="managers-title">
          <div>
            <p className="kicker">For managers</p>
            <h2 id="managers-title">See what’s out and who has it.</h2>
            <p className="section-intro">Check what’s available, overdue or awaiting a repair from one equipment board.</p>
            <ul className="features" role="list">
              <li><span aria-hidden="true">✓</span>Print QR labels for the equipment you already use.</li>
              <li><span aria-hidden="true">✓</span>Set when an item should be flagged as overdue.</li>
              <li><span aria-hidden="true">✓</span>Filter and export equipment history.</li>
            </ul>
          </div>
          <div className="board-frame">
            <div className="board">
              <div className="board-heading"><h3>Equipment board</h3><span>Example</span></div>
              <ul role="list">
                {boardExample.map(({ item, holder, status, tone }) => (
                  <li key={item}>
                    <div><strong>{item}</strong>{holder && <small>Held by {holder}</small>}</div>
                    <span className={`status status-${tone}`}>{status}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="pricing" id="pricing" aria-labelledby="pricing-title">
          <div className="wrap">
            <h2 id="pricing-title">Pilot pricing</h2>
            <p className="section-intro">
              One plan per facility includes QR labels, staff collection and return, the equipment board,
              overdue flags, and history export.
            </p>
            <div className="price-options">
              <article className="price-card">
                <h3>Monthly</h3>
                <p className="price"><strong>A{formatAud.format(pricing.monthly)}</strong> per facility per month</p>
              </article>
              <article className="price-card price-card-annual">
                <h3>Annual</h3>
                <p className="price"><strong>A{formatAud.format(pricing.annual)}</strong> per facility per year</p>
                <p>Billed annually. Save A{formatAud.format(annualSavings)} compared with monthly billing.</p>
              </article>
            </div>
            <div className="pricing-notes">
              <p>Indicative pilot prices in AUD.</p>
              <a className="text-link" href="#pilot">Ask about multi-site pricing</a>
            </div>
          </div>
        </section>

        <section className="wrap pilot" id="pilot" aria-labelledby="pilot-title">
          <div>
            <h2 id="pilot-title">Try AssetTap at your care home.</h2>
            <p>We’re working with a small number of Australian aged-care homes during the pilot.</p>
          </div>
          {pilotEmail ? (
            <a className="button button-light" href={`mailto:${pilotEmail}?subject=AssetTap%20pilot`}>Email the pilot team</a>
          ) : (
            <Link className="button button-light" href="/signup">Manager sign up</Link>
          )}
        </section>
      </main>

      <footer className="footer">
        <div className="wrap footer-inner">
          <div><Brand /><p className="copyright">© {new Date().getFullYear()} {SITE_NAME}</p></div>
          <nav className="foot-links" aria-label="Footer navigation">
            <a href="#pricing">Pricing</a>
            <Link href="/privacy">Privacy (draft)</Link>
            <Link href="/terms">Terms (draft)</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
