import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";

export function ManagerAuthFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main id="main" className="min-h-screen bg-[#f7f7ef] px-5 py-8 sm:py-14">
      <div className="mx-auto max-w-md">
        <Link href="/" className="inline-flex rounded-lg" aria-label="AssetTap home"><BrandMark /></Link>
        <section aria-labelledby="auth-title" className="mt-6 rounded-[1.5rem] border border-[#dce5d9] bg-white p-6 shadow-[0_12px_40px_#0a3d390a] sm:p-8">
          <h1 id="auth-title" className="mb-6 text-3xl leading-tight font-extrabold tracking-tight text-brand-900">{title}</h1>
          {children}
        </section>
      </div>
    </main>
  );
}
