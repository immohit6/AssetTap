import type { Metadata } from "next";
import { PlatformLoginForm } from "./PlatformLoginForm";

export const metadata: Metadata = { title: "Operator sign-in", robots: { index: false, follow: false } };

export default function PlatformLoginPage() {
  return (
    <main id="main" className="mx-auto max-w-sm px-4 py-16">
      <p className="mb-2 text-center text-xl font-bold text-brand-700">AssetTap</p>
      <h1 className="mb-6 text-center text-2xl font-bold">Operator sign-in</h1>
      <PlatformLoginForm />
      <p className="mt-6 text-center text-sm text-slate-600">For AssetTap staff only. Every attempt is logged.</p>
    </main>
  );
}
