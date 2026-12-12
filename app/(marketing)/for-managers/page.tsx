import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import ManagerBoard from "../ManagerBoard";
import { Arrow, Check } from "../site-ui";

export const metadata: Metadata = {
  title: "For managers",
  description: "See who has shared equipment, when it’s due back and what needs attention at shift handover.",
};

const features = [
  { title: "What’s available", text: "See every phone, radio, key and tablet at a glance, and which ones are ready to collect." },
  { title: "Who has it", text: "Each item shows who collected it and when, so there is always someone to ask." },
  { title: "When it’s due back", text: "Set when an item should be flagged as overdue. AssetTap follows your shifts, including overnight." },
  { title: "Handover", text: "Equipment and shift handovers are confirmed by both people, with a note for the next team." },
  { title: "Faults", text: "Staff report a problem from the same screen they return the item on. Managers see what is waiting on a repair." },
  { title: "Equipment history", text: "Every collect, return and handover is kept. Filter the history and export it when you need it." },
] as const;

const setup = [
  "Register the equipment you already use.",
  "Print QR labels from AssetTap on your own printer.",
  "Give staff their sign-in details and set up a shared tablet.",
] as const;

const owners = [
  { title: "Your facilities", text: "See and manage the facilities in your organisation from one account." },
  { title: "Your team", text: "Decide who can manage equipment, staff and settings, one facility at a time." },
  { title: "Your subscription", text: "Choose and change your plan, and keep your billing details up to date." },
] as const;

export default function Page() {
  return (
    <>
      <section className="page-hero" id="for-managers" aria-labelledby="managers-title">
        <div className="wrap managers-hero">
          <div>
            <p className="eyebrow">For managers</p>
            <h1 id="managers-title" className="page-title">See what’s out <em>and who has it.</em></h1>
            <p className="lead">Give hospital and aged care teams one board to see what’s available, overdue or awaiting repair.</p>
            <div className="hero-actions">
              <Link className="button" href="/pricing">See pricing for your facility<Arrow /></Link>
              <Link className="text-link" href="/contact">Contact us</Link>
            </div>
          </div>
          <ManagerBoard />
        </div>
      </section>

      <section className="features" aria-labelledby="features-title">
        <div className="wrap">
          <header className="section-head">
            <p className="eyebrow">What you can see</p>
            <h2 id="features-title">Everything that matters at <em>shift change.</em></h2>
          </header>
          <div className="feature-grid">
            {features.map(({ title, text }) => (
              <article className="feature" key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
          <p className="features-note">Inspections, recurring tasks and reports are available where your organisation has them enabled.</p>
        </div>
      </section>

      <section className="setup" aria-labelledby="setup-title">
        <div className="wrap setup-grid">
          <figure className="setup-photo">
            <Image src="/shared-equipment-slate.webp" alt="A QR-labelled ward radio, phone and keys on a blue-grey surface." width={1320} height={990}
              sizes="(min-width: 1100px) 560px, (min-width: 761px) 46vw, 100vw" />
          </figure>
          <div>
            <p className="eyebrow">Set up in an afternoon</p>
            <h2 id="setup-title">Label what you already <em>have.</em></h2>
            <ul className="tick-list" role="list">
              {setup.map((line) => <li key={line}><Check />{line}</li>)}
            </ul>
            <p className="setup-note">AssetTap does not sell hardware. You print the labels and stick them on equipment you already own.</p>
            <Link className="text-link" href="/help/getting-started">Read the setup guide<Arrow /></Link>
          </div>
        </div>
      </section>

      <section className="owners" aria-labelledby="owners-title">
        <div className="wrap">
          <header className="section-head">
            <p className="eyebrow">For organisation owners</p>
            <h2 id="owners-title">Oversight of your own sites, <em>your own team.</em></h2>
          </header>
          <div className="owner-grid">
            {owners.map(({ title, text }) => (
              <article className="owner" key={title}><h3>{title}</h3><p>{text}</p></article>
            ))}
          </div>
          <p className="owners-cta">Running more than one site? <Link className="text-link" href="/contact#multi-site">Ask us about a multi-site quote<Arrow /></Link></p>
        </div>
      </section>
    </>
  );
}
