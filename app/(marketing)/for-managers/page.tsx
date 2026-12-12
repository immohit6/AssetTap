import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";

const boardExample = [
  { item: "Ward phone", holder: null, status: "Available", tone: "available" },
  { item: "Ward radio", holder: "Sam R.", status: "Checked out", tone: "out" },
  { item: "Medication room key", holder: "Jo M.", status: "Overdue", tone: "overdue" },
];

export const metadata: Metadata = {
  title: "For managers",
  description: "See who has shared equipment, when it’s due back and what needs attention at shift handover.",
};

export default function Page() {
  return (
    <section className="wrap managers" id="for-managers" aria-labelledby="managers-title">
      <div>
        <p className="kicker">For managers</p>
        <h1 id="managers-title" className="page-title">See what’s out and who has it.</h1>
        <p className="section-intro">Give hospital and aged care teams one board to see what’s available, overdue or awaiting repair.</p>
        <ul className="features" role="list">
          <li><span aria-hidden="true">✓</span>Print QR labels for the equipment you already use.</li>
          <li><span aria-hidden="true">✓</span>Set when an item should be flagged as overdue.</li>
          <li><span aria-hidden="true">✓</span>Filter and export equipment history.</li>
        </ul>
        <div className="route-actions">
          <Link className="button" href="/pricing">See pricing for your facility</Link>
          <Link className="text-link" href="/contact">Contact us</Link>
        </div>
      </div>
      <figure className="manager-example">
        <Image src="/shared-equipment-slate.webp" alt="A QR-labelled ward radio, phone and keys on a blue-grey surface." width={1320} height={990}
          sizes="(min-width: 1280px) 565px, (min-width: 761px) 48vw, 100vw" />
        <div className="board">
          <div className="board-heading"><h2>Equipment board</h2><span>Fictional example</span></div>
          <ul role="list">
            {boardExample.map(({ item, holder, status, tone }) => (
              <li key={item}>
                <div><strong>{item}</strong>{holder && <small>Held by {holder}</small>}</div>
                <span className={`status status-${tone}`}>{status}</span>
              </li>
            ))}
          </ul>
        </div>
      </figure>
    </section>
  );
}
