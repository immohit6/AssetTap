import { BrandWordmark } from "@/components/BrandWordmark";
import type { Metadata } from "next";
export const metadata: Metadata = { title: "Back soon", robots: { index: false, follow: false } };
export default function Maintenance() {
  return (
    <main id="main" className="reading-page mx-auto max-w-2xl px-5 py-12">
      <BrandWordmark href="/" className="mb-5" />
      <h1 className="text-2xl font-bold">Asset Tap is being looked after</h1>
      <p className="mt-3 text-slate-700">The manager pages are paused for a short time while we do some work. Please try again soon.</p>
      <p className="mt-3 rounded-lg border border-teal-200 bg-teal-50 p-3 text-slate-800"><strong>Staff:</strong> scanning, collecting and returning equipment still works as normal. Nothing has been lost.</p>
    </main>
  );
}
