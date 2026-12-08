import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";

export function StaffPageFrame({ children, context }: { children: React.ReactNode; context: string }) {
  return (
    <div className="min-h-screen bg-[#f7f7ef] text-[#172b25]">
      <header className="border-b border-[#dce5d9] bg-[#fbfcf7]">
        <div className="mx-auto flex min-h-16 max-w-5xl items-center justify-between gap-4 px-5 sm:px-8">
          <Link href="/" className="inline-flex rounded-lg" aria-label="AssetTap home"><BrandMark /></Link>
          <p className="text-right text-xs font-semibold text-[#496359] sm:text-sm">{context}</p>
        </div>
      </header>
      <main id="main">{children}</main>
    </div>
  );
}

export function StaffNotice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mx-5 mt-8 max-w-md rounded-[1.5rem] border border-[#dce5d9] bg-white p-6 shadow-[0_12px_40px_#0a3d390a] sm:mx-auto sm:mt-14 sm:p-8">
      <h1 className="text-2xl leading-tight font-extrabold tracking-tight text-brand-900 sm:text-3xl">{title}</h1>
      {children}
    </section>
  );
}
