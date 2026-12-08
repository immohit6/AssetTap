import Image from "next/image";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { CONTACT_EMAIL, TAGLINE } from "@/lib/site";

const pilotLink = `mailto:${CONTACT_EMAIL}?subject=AssetTap%20pilot`;

const steps = [
  { number: "01", title: "Scan", body: "Scan the QR label on the equipment with your phone camera, or select the item on the shared tablet." },
  { number: "02", title: "Collect", body: "Enter your six-digit staff PIN and tap Collect. The live board shows who has the item." },
  { number: "03", title: "Return", body: "Tap Return when you’re done. If something breaks, report it so the team knows it’s out of use." },
];

const boardRows = [
  { name: "Ward radio 03", detail: "Radio · R-03", status: "Available", holder: "—", tone: "bg-emerald-50 text-emerald-900" },
  { name: "Shared phone 02", detail: "Phone · P-02", status: "Checked out", holder: "Sam T.", tone: "bg-sky-50 text-sky-900" },
  { name: "Equipment keys", detail: "Keys · K-01", status: "Overdue", holder: "Alex M.", tone: "bg-amber-50 text-amber-950" },
];

function LinkArrow() {
  return (
    <span aria-hidden className="relative inline-block size-3 shrink-0">
      <span className="absolute top-0 right-0 size-2 border-t-[1.5px] border-r-[1.5px]" />
      <span className="absolute top-1 left-0.5 h-[1.5px] w-2.5 -rotate-45 bg-current" />
    </span>
  );
}

export default function Home() {
  return (
    <div className="min-h-screen bg-[#f7f7ef] text-[#172b25]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:bg-white focus:p-3">
        Skip to content
      </a>
      <header className="border-b border-[#e3e6da]">
        <div className="mx-auto flex min-h-[4.75rem] max-w-7xl items-center justify-between gap-3 px-5 sm:px-8 lg:px-12">
          <Link href="/" className="inline-flex rounded-lg" aria-label="AssetTap home"><BrandMark /></Link>
          <nav aria-label="Main" className="flex items-center gap-6 lg:gap-9">
            <a href="#how-it-works" className="hidden rounded-sm text-sm font-semibold hover:text-brand-700 hover:underline sm:inline">How it works</a>
            <a href="#managers" className="hidden rounded-sm text-sm font-semibold hover:text-brand-700 hover:underline md:inline">For managers</a>
            <Link href="/login" className="inline-flex min-h-11 items-center rounded-full border border-[#c8d6ca] px-4 text-sm font-bold text-brand-900 transition-colors hover:bg-brand-100 sm:px-5">
              Manager log in
            </Link>
          </nav>
        </div>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-7xl items-center gap-8 px-5 pt-10 pb-12 sm:px-8 sm:pt-14 sm:pb-16 lg:grid-cols-[0.86fr_1.14fr] lg:gap-12 lg:px-12 lg:pt-[4.5rem] lg:pb-[4.5rem]">
          <div>
            <p className="mb-5 flex items-center gap-2.5 text-sm font-semibold text-brand-900">
              <span aria-hidden className="size-2 rounded-full bg-brand-600" /> Designed for Australian aged care
            </p>
            <h1 className="text-[clamp(3.4rem,12.5vw,7.2rem)] leading-[0.92] font-extrabold tracking-[-0.076em] text-brand-900 lg:text-[clamp(4.6rem,8.4vw,7.2rem)]" aria-label={TAGLINE}>
              Scan.<br />Collect.<br /><span className="text-brand-600">Return.</span>
            </h1>
            <p className="mt-6 max-w-[34ch] text-lg leading-relaxed text-[#425950] sm:text-xl">
              Know who has the phone, radio or key, on every shift.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2">
              <a href={pilotLink} className="btn btn-primary min-h-12! rounded-full! px-5! sm:px-6!">
                Ask about the pilot <LinkArrow />
              </a>
              <Link href="/signup" className="inline-flex min-h-11 items-center rounded-sm text-sm font-bold text-brand-900 underline decoration-[#9db3a8] underline-offset-4 hover:decoration-current">
                Manager sign up
              </Link>
            </div>
          </div>

          <figure className="relative isolate aspect-[5/4] overflow-hidden rounded-[1.6rem] bg-[#173d34] sm:aspect-[4/3] sm:rounded-[2rem] lg:aspect-[1.11]">
            <Image
              src="/assettap-equipment.webp"
              alt="A shared work radio, phone and equipment tag on a dark teal surface"
              fill
              preload
              sizes="(min-width: 1280px) 652px, (min-width: 1024px) 53vw, 100vw"
              className="object-cover"
            />
            <div className="absolute right-3 bottom-3 left-3 flex max-w-[17rem] items-center gap-3 rounded-2xl bg-[#fafdf4] p-3 text-brand-900 shadow-[0_12px_40px_#05171555] sm:right-5 sm:bottom-5 sm:left-auto sm:px-4 sm:py-3.5">
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[#dcefd8] text-xl font-bold text-brand-900">✓</span>
              <div>
                <p className="text-sm font-extrabold">Ward radio 03 returned</p>
                <p className="mt-0.5 text-xs font-medium text-[#466257]">Example staff confirmation</p>
              </div>
            </div>
          </figure>
        </section>

        <section id="how-it-works" aria-labelledby="how" className="scroll-mt-6 border-y border-[#dce8dd] bg-[#e9f1e5]">
          <div className="mx-auto max-w-7xl px-5 py-10 sm:px-8 sm:py-14 lg:px-12">
            <div className="grid gap-6 sm:gap-8 lg:grid-cols-[1.04fr_2fr] lg:items-start">
              <div>
                <h2 id="how" className="text-3xl leading-tight font-extrabold tracking-[-0.04em] text-brand-900 sm:text-4xl">How it works</h2>
                <p className="mt-2 max-w-[25ch] leading-relaxed text-[#466055]">Staff use their PIN on their phone or a shared ward tablet.</p>
              </div>
              <ol className="grid gap-3 sm:grid-cols-3">
                {steps.map(({ number, title, body }) => (
                  <li key={title} className="rounded-2xl border border-[#d6e2d3] bg-[#f8fbf3] p-5">
                    <span aria-hidden className="grid size-9 place-items-center rounded-full bg-[#deedda] text-xs font-extrabold tabular-nums text-brand-900">{number}</span>
                    <h3 className="mt-4 text-xl font-extrabold tracking-tight text-brand-900">{title}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#435a50]">{body}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        <section id="managers" aria-labelledby="manager-heading" className="mx-auto grid max-w-7xl scroll-mt-6 items-center gap-8 px-5 py-12 sm:px-8 sm:py-16 lg:grid-cols-[1fr_1.15fr] lg:gap-14 lg:px-12 lg:py-20">
          <div>
            <h2 id="manager-heading" className="max-w-[16ch] text-3xl leading-[1.04] font-extrabold tracking-[-0.05em] text-brand-900 sm:text-5xl">
              See what’s out at handover.
            </h2>
            <p className="mt-4 max-w-[43ch] leading-relaxed text-[#435a50] sm:text-lg">
              The live board shows who has each item, how long it’s been out, and which equipment needs attention.
            </p>
            <ul className="mt-6 space-y-3 text-sm font-semibold text-brand-900 sm:text-base">
              {["Print QR labels for your equipment", "Set up a shared tablet for the ward", "Filter and export equipment history"].map((item) => (
                <li key={item} className="flex items-center gap-3">
                  <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-[#dcebd8] text-sm">✓</span>{item}
                </li>
              ))}
            </ul>
          </div>

          <figure className="rounded-[1.5rem] bg-[#173d34] p-3 sm:p-6">
            <div className="overflow-hidden rounded-2xl bg-white">
              <div className="flex items-center justify-between gap-2 border-b border-[#e3e9e4] px-4 py-3 sm:px-5 sm:py-4">
                <p id="example-board" className="font-extrabold tracking-tight text-brand-900">Live board example</p>
                <span className="shrink-0 rounded-full bg-[#eaf2e6] px-2.5 py-1 text-[0.7rem] font-bold text-brand-900">Wattle House</span>
              </div>
              <table aria-labelledby="example-board" className="w-full text-left text-sm">
                <thead className="bg-[#f4f7f3] text-xs text-[#425950]">
                  <tr><th scope="col" className="px-3 py-2 font-semibold sm:px-5">Item</th><th scope="col" className="px-2 py-2 font-semibold">Status</th><th scope="col" className="px-2 py-2 font-semibold sm:px-4">Held by</th></tr>
                </thead>
                <tbody className="divide-y divide-[#e6ebe5]">
                  {boardRows.map(({ name, detail, status, holder, tone }) => (
                    <tr key={name}>
                      <th scope="row" className="px-3 py-3 font-bold sm:px-5"><span className="block">{name}</span><span className="text-xs font-normal text-[#536b60]">{detail}</span></th>
                      <td className="px-2 py-3"><span className={`inline-block rounded-full px-2 py-1 text-xs font-bold ${tone}`}>{status}</span></td>
                      <td className="px-2 py-3 text-xs sm:px-4 sm:text-sm">{holder}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </figure>
        </section>

        <section aria-labelledby="pilot" className="bg-[#dfead8]">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 px-5 py-9 sm:px-8 sm:py-12 lg:px-12">
            <div>
              <h2 id="pilot" className="text-3xl font-extrabold tracking-[-0.04em] text-brand-900">Join the AssetTap pilot</h2>
              <p className="mt-2 text-[#435a50]">We’re working with a small group of care homes. Get in touch about access and pricing.</p>
            </div>
            <a href={pilotLink} className="btn btn-primary min-h-12! shrink-0 rounded-full! px-5!">Ask about the pilot <LinkArrow /></a>
          </div>
        </section>
      </main>

      <footer className="bg-[#173d34] text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-10 gap-y-5 px-5 py-7 sm:px-8 lg:px-12">
          <Link href="/" className="inline-flex rounded-lg" aria-label="AssetTap home"><BrandMark inverse /></Link>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-[#e1eedc]">
            <a className="hover:underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
            <Link className="hover:underline" href="/privacy">Privacy (draft)</Link>
            <Link className="hover:underline" href="/terms">Terms (draft)</Link>
          </nav>
          <small className="text-[#d4e5d6]">© {new Date().getFullYear()} AssetTap</small>
        </div>
      </footer>
    </div>
  );
}
