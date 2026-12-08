import { BrandWordmark } from "@/components/BrandWordmark";
import Link from "next/link";

export const metadata = { title: "Terms of service (draft)" };

export default function Page() {
  return (
    <main id="main" className="reading-page mx-auto max-w-3xl px-5 py-10">
      <BrandWordmark href="/" className="mb-5" />
      <p role="note" className="rounded-lg border-2 border-amber-500 bg-amber-50 p-3 font-bold text-amber-900">
        DRAFT: placeholder only. Not legal advice and not yet reviewed by a lawyer.
      </p>
      <h1 className="mt-6 text-3xl font-bold">Terms of service</h1>
      <div className="mt-4 space-y-3 text-slate-700">
        <p>The terms that apply to AssetTap pilot customers are being prepared. Pilot participants will receive written terms directly. This page is a placeholder and has no legal effect.</p>
      </div>
      <p className="mt-8"><Link className="underline" href="/">Back to home</Link></p>
    </main>
  );
}
