import Link from "next/link";
import { Header, Footer, primary, secondary, frame } from "@/components/marketing/Chrome";
import ProductDemo from "@/components/marketing/ProductDemo";

const features = [
  { n:"01", title:"Know who has what.", text:"See which items are available, checked out, overdue or faulty. Find the recorded holder without chasing an entire shift." },
  { n:"02", title:"Make every handback count.", text:"A simple collect-and-return workflow records equipment movements and timestamps in one searchable history." },
  { n:"03", title:"Keep equipment ready.", text:"Report a fault at the point of use. Managers can review and clear faults before the equipment is collected again." },
  { n:"04", title:"Get set up, not bogged down.", text:"Import staff, print equipment QR labels and offer a shared tablet kiosk for teams without personal phones." },
];
const steps = [
  ["01", "Label your equipment", "Create assets, print their individual QR labels and attach them to shared items."],
  ["02", "Scan and collect", "Staff scan the label or use a shared kiosk, verify their identity and collect an available item."],
  ["03", "Return with confidence", "Staff return the item when finished. Managers can review the equipment history and overdue flags."],
];
const industries = [
  ["Aged care", "Shift phones, shared tablets and radios", "Initial pilot focus"],
  ["Security", "Radios, keys and shared devices", "Potential use case"],
  ["Warehousing", "Handheld scanners and equipment", "Potential use case"],
  ["Trades", "Shared tools and work devices", "Potential use case"],
];
export default function Home() {
  return <div className="min-h-screen bg-[#fbfcf8] text-[#183b2e]">
    <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3">Skip to content</a>
    <Header/>
    <main id="main">
      <section className="relative overflow-hidden border-b border-[#dce5dc] bg-[radial-gradient(ellipse_at_top_right,#e2eee0_0%,#fbfcf8_55%)]">
        <div className={frame + " grid items-center gap-12 py-16 sm:py-24 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16 lg:py-28"}>
          <div>
            <p className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#cdddcf] bg-white/70 px-3 py-1.5 text-xs font-semibold tracking-wide text-[#34654d]"><span className="h-2 w-2 rounded-full bg-[#438367]" aria-hidden="true"/> BUILT FOR SHARED EQUIPMENT</p>
            <h1 className="text-[clamp(3rem,6vw,5.5rem)] font-semibold leading-[0.99] tracking-[-0.075em] text-[#123f37]">Know who<br className="hidden sm:block"/> has what.<br/><span className="text-[#56816a]">Every shift.</span></h1>
            <p className="mt-7 max-w-lg text-lg leading-relaxed text-[#52685b]">Stop chasing phones, keys, radios and tablets. AssetTap gives shift-based teams one simple way to collect, track and return shared equipment.</p>
            <div className="mt-8 flex flex-wrap gap-3"><Link href="/signup" className={primary}>Get started <span aria-hidden="true" className="ml-3">↗</span></Link><a href="#demo" className={secondary}>Try the demo <span aria-hidden="true" className="ml-3">↓</span></a></div>
            <p className="mt-5 text-sm text-[#52685b]">No staff app download. No separate staff account.</p>
          </div>
          <div id="demo" className="min-w-0 scroll-mt-6"><ProductDemo/></div>
        </div>
      </section>
      <div className="border-b border-[#dce5dc] bg-white"><div className={frame + " grid gap-4 py-6 text-sm font-semibold text-[#40584d] sm:grid-cols-3 sm:text-center"}><p>01 / Scan or use a shared kiosk</p><p>02 / Record custody at collection</p><p>03 / See equipment status in one place</p></div></div>
      <section id="product" className={frame + " scroll-mt-6 py-16 sm:py-24"}>
        <p className="text-xs font-bold uppercase tracking-[0.17em] text-[#56816a]">The product</p>
        <h2 className="mt-4 max-w-3xl text-4xl font-semibold leading-tight tracking-[-0.05em] sm:text-5xl">Less searching.<br/>More time for the work that matters.</h2>
        <div className="mt-10 grid gap-4 sm:grid-cols-2">{features.map(f=><article key={f.n} className="rounded-2xl border border-[#dce5dc] bg-white p-6 sm:p-8"><p className="text-xs font-semibold tracking-widest text-[#56816a]">{f.n} /</p><h3 className="mt-8 text-2xl font-semibold tracking-tight">{f.title}</h3><p className="mt-3 max-w-md leading-relaxed text-[#52685b]">{f.text}</p></article>)}</div>
      </section>
      <section id="how-it-works" className="scroll-mt-6 bg-[#123f37] text-[#f5f8f1]">
        <div className={frame + " py-16 sm:py-24"}><p className="text-xs font-bold uppercase tracking-[0.17em] text-[#b7d7bf]">How it works</p><h2 className="mt-4 text-4xl font-semibold tracking-[-0.05em] sm:text-5xl">Scan. Collect. Return.</h2>
          <div className="mt-12 grid gap-8 md:grid-cols-3">{steps.map(([n,title,text])=><article key={n} className="border-t border-[#6c9580] pt-5"><p className="text-sm font-semibold text-[#b7d7bf]">{n}</p><h3 className="mt-5 text-2xl font-semibold tracking-tight">{title}</h3><p className="mt-3 leading-relaxed text-[#d5e6d9]">{text}</p></article>)}</div>
        </div>
      </section>
      <section id="industries" className={frame + " scroll-mt-6 py-16 sm:py-24"}><p className="text-xs font-bold uppercase tracking-[0.17em] text-[#56816a]">Made for real workplaces</p><h2 className="mt-4 text-4xl font-semibold tracking-[-0.05em] sm:text-5xl">Equipment moves. Accountability should follow.</h2><p className="mt-4 max-w-2xl leading-relaxed text-[#52685b]">Starting with Australian residential aged care, AssetTap is designed around shared equipment rather than one particular device.</p><div className="mt-9 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{industries.map(([name,text,status])=><article key={name} className="rounded-2xl border border-[#dce5dc] bg-white p-6"><p className="text-xs font-semibold text-[#56816a]">{status}</p><h3 className="mt-5 text-xl font-semibold">{name}</h3><p className="mt-2 text-sm leading-relaxed text-[#52685b]">{text}</p></article>)}</div></section>
      <section className={frame + " pb-16 sm:pb-24"}><div className="grid items-center gap-6 rounded-[28px] bg-[#e6eee2] p-7 sm:p-12 md:grid-cols-[1fr_auto]"><div><p className="text-xs font-bold uppercase tracking-widest text-[#56816a]">Get started</p><h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Make your next shift simpler.</h2><p className="mt-3 max-w-xl text-[#52685b]">Explore the pilot account flow or see the proposed subscription options. Payments are not yet enabled.</p></div><div className="flex flex-wrap gap-3"><Link href="/signup" className={primary}>Create an account</Link><Link href="/pricing" className={secondary}>View pricing</Link></div></div></section>
    </main>
    <Footer/>
  </div>;
}
