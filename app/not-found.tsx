import type { Metadata } from "next";
import Link from "next/link";
import { AccountFrame } from "@/components/AccountFrame";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <AccountFrame title="We can't find that page" showPhoto={false}>
      <p className="mt-3 text-slate-700">The address may be wrong or the page may have moved. If you scanned a QR label and see this, ask a manager to check the label.</p>
      <Link href="/" className="btn btn-primary mt-6 inline-flex">Go to the home page</Link>
    </AccountFrame>
  );
}
