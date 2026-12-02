import Link from "next/link";

export const primary = "inline-flex min-h-12 items-center justify-center rounded-xl bg-[#123f37] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#20594a] focus-visible:outline-offset-4";
export const secondary = "inline-flex min-h-12 items-center justify-center rounded-xl border border-[#bdcdc5] bg-white px-6 py-3 text-sm font-semibold text-[#123f37] transition-colors hover:bg-[#edf3ee]";
export const frame = "mx-auto w-full max-w-7xl px-5 sm:px-8 lg:px-12";

export function Brand() {
  return <Link href="/" className="inline-flex items-center gap-2.5 text-[23px] font-bold tracking-[-0.055em] text-[#123f37]" aria-label="AssetTap home">
    <svg aria-hidden="true" width="34" height="34" viewBox="0 0 34 34" fill="none"><rect width="34" height="34" rx="10" fill="#123f37"/><path d="M10 14v-4h4m6 0h4v4m0 6v4h-4m-6 0h-4v-4M11 17h12" stroke="#c9e9d2" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
    AssetTap<span className="-ml-2 text-[#47836b]">.</span>
  </Link>;
}

export function Header() {
  return <header className="border-b border-[#e1e8e0] bg-[#fbfcf8]">
    <div className={frame + " flex flex-wrap items-center justify-between gap-x-5 gap-y-3 py-4"}>
      <Brand/>
      <nav aria-label="Main navigation" className="order-3 flex w-full flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#e1e8e0] pt-3 text-sm font-medium text-[#40584d] md:order-0 md:w-auto md:border-0 md:pt-0">
        <Link href="/#product" className="hover:text-[#123f37]">Product</Link>
        <Link href="/#how-it-works" className="hover:text-[#123f37]">How it works</Link>
        <Link href="/#industries" className="hover:text-[#123f37]">Industries</Link>
        <Link href="/pricing" className="hover:text-[#123f37]">Pricing</Link>
      </nav>
      <div className="flex items-center gap-3">
        <Link href="/login" className="py-2 text-sm font-semibold text-[#123f37]">Log in</Link>
        <Link href="/signup" className={primary + " !min-h-10 !px-4 !py-2"}>Get started <span aria-hidden="true" className="ml-2">↗</span></Link>
      </div>
    </div>
  </header>;
}

export function Footer() {
  return <footer className="border-t border-[#dce5dc] bg-[#edf2eb] text-[#40584d]">
    <div className={frame + " grid gap-8 py-12 sm:grid-cols-2 lg:grid-cols-4"}>
      <div><Brand/><p className="mt-4 max-w-xs text-sm leading-relaxed">Shared equipment, accounted for. Designed for the everyday realities of shift-based teams.</p></div>
      <div className="space-y-3 text-sm"><h2 className="font-bold text-[#123f37]">Explore</h2><Link className="block" href="/#product">Product</Link><Link className="block" href="/#demo">Interactive demo</Link><Link className="block" href="/pricing">Pricing</Link></div>
      <div className="space-y-3 text-sm"><h2 className="font-bold text-[#123f37]">Account</h2><Link className="block" href="/signup">Create manager account</Link><Link className="block" href="/login">Manager log in</Link></div>
      <div className="space-y-3 text-sm"><h2 className="font-bold text-[#123f37]">Information</h2><Link className="block" href="/privacy">Privacy (draft)</Link><Link className="block" href="/terms">Terms (draft)</Link><p className="text-xs">Pilot edition · Australian aged care focus</p></div>
    </div>
    <div className={frame + " border-t border-[#dce5dc] py-5 text-xs"}>© {new Date().getFullYear()} AssetTap. Scan. Collect. Return.</div>
  </footer>;
}
