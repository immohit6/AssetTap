import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="text-2xl font-bold">We can&apos;t find that page</h1>
      <p className="mt-3 text-slate-700">The address may be wrong or the page may have moved. If you scanned a QR label and see this, ask a manager to check the label.</p>
      <Link href="/" className="btn btn-primary mt-6 inline-flex">Go to the home page</Link>
    </main>
  );
}
