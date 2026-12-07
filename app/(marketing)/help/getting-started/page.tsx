import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Getting started guide", description: "Set up AssetTap at your facility in seven steps." };

const STEPS = [
  ["Configure your facility", "In Settings, check the facility name, time zone and shift times. Shift times decide when equipment is due back."],
  ["Add your staff", "On the Staff page, add people one at a time or import a spreadsheet with their name and Employee ID. Staff never need an account; they sign equipment in and out with their own staff sign-in details."],
  ["Add your equipment", "On the Assets page, add each phone, radio, key or tablet with a name and category."],
  ["Generate QR labels", "On the Labels page, print a QR label for each item and stick it somewhere easy to scan."],
  ["Configure allocation rules", "On the Equipment allocation page, choose which roles may take which equipment, and which phones belong to particular people."],
  ["Set up a kiosk tablet or docking station (if you use one)", "Optional. On the Tablets page, create a tablet link and open it on a shared tablet so staff can collect and return in one place."],
  ["Begin tracking", "Ask a staff member to scan a label and collect an item. It appears on the live board straight away."],
] as const;

export default function GettingStartedPage() {
  return (
    <main id="main" className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold">Getting started with AssetTap</h1>
      <p className="mt-3 text-lg text-slate-700">Most facilities are tracking equipment within an hour. Work through these steps in order; the checklist in your account ticks them off as you go.</p>
      <ol className="mt-8 space-y-6">
        {STEPS.map(([title, body], i) => (
          <li key={title} className="flex gap-4">
            <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 font-bold text-white">{i + 1}</span>
            <div><h2 className="text-lg font-semibold">{title}</h2><p className="mt-1 text-slate-700">{body}</p></div>
          </li>
        ))}
      </ol>
      <p className="mt-10">Need a hand? <Link className="underline" href="/contact">Contact us</Link> and we&apos;ll walk you through it.</p>
    </main>
  );
}
