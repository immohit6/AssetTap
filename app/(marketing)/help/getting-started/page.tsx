import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Getting started guide", description: "Set up AssetTap at your facility in seven steps." };

const STEPS = [
  ["Configure your facility", "In Settings, check the facility name, time zone and return rules. These rules determine when equipment is due back."],
  ["Add your staff", "On the Staff page, add people one at a time or import a spreadsheet with their name and Employee ID. Staff never need an account; they sign equipment in and out with their own staff sign-in details."],
  ["Add your equipment", "On the Assets page, add each phone, radio, key or tablet with a name and category."],
  ["Generate QR labels", "On the Labels page, print a QR label for each item and stick it somewhere easy to scan."],
  ["Configure allocation rules", "On the Equipment allocation page, choose which roles may take which equipment, and which phones belong to particular people."],
  ["Set up a shared tablet (optional)", "On the Tablets page, create a tablet link and open it on a shared tablet so staff can collect and return in one place."],
  ["Begin tracking", "Ask a staff member to scan a label and collect an item. It appears on the live board straight away."],
] as const;

export default function GettingStartedPage() {
  return (
    <section className="page-hero guide-page" aria-labelledby="guide-title">
      <div className="wrap">
      <p className="eyebrow">Setup guide</p>
      <h1 className="page-title" id="guide-title">Getting started with AssetTap</h1>
      <p className="lead">Follow the checklist in your manager account to set up your facility and track your first item.</p>
      <ol className="guide-steps" role="list">
        {STEPS.map(([title, body], i) => (
          <li key={title}>
            <span aria-hidden="true" className="guide-step-number">{i + 1}</span>
            <div><h2>{title}</h2><p>{body}</p></div>
          </li>
        ))}
      </ol>
      <p className="guide-support">Need a hand? <Link href="/contact">Contact us</Link> and we’ll walk you through it.</p>
      </div>
    </section>
  );
}
