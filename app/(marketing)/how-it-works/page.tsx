import Link from "next/link";
import type { Metadata } from "next";
import { TAGLINE } from "@/lib/site";

const steps = [
  {
    title: "Scan",
    icon: null,
    text: "Scan the QR label with a phone camera, or select the item on the shared ward tablet.",
  },
  {
    title: "Collect",
    icon: "✓",
    text: "Enter your staff sign-in code and tap Collect. Asset Tap records who took the item and when.",
  },
  {
    title: "Return",
    icon: "↶",
    text: "Scan or select the item again and tap Return. You can report a fault from the same screen.",
  },
];

export const metadata: Metadata = {
  title: "How it works",
  description: "See how healthcare staff scan, collect and return shared equipment on a phone or shared tablet.",
};

export default function Page() {
  return (
    <>
      <section className="workflow landing-detail" id="how-it-works" aria-labelledby="workflow-title">
        <div className="wrap">
          <p className="kicker">How it works</p>
          <h1 id="workflow-title" className="page-title">{TAGLINE}</h1>
          <p className="section-intro">Use a phone camera or the shared ward tablet. There’s no app for staff to install.</p>
          <ol className="steps" role="list">
            {steps.map(({ title, icon, text }) => (
              <li className="step" key={title}>
                <span className="step-icon" aria-hidden="true">{icon ?? <span className="qr" />}</span>
                <h2>{title}</h2>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <div className="wrap route-actions">
        <Link className="button" href="/for-managers">See what managers can see</Link>
        <Link className="text-link" href="/contact">Contact us</Link>
      </div>
    </>
  );
}
