import Link from "next/link";
import { CONTACT_EMAIL, SITE_NAME, TAGLINE } from "@/lib/site";

const steps = [
  { n: "1", title: "Scan", body: "Every phone, radio, key or tablet wears a QR label. Scan it with any phone camera, or tap the item on the shared ward tablet." },
  { n: "2", title: "Collect", body: "Enter your Employee ID and PIN, then tap Collect. No app to install, no account to create. It takes about ten seconds." },
  { n: "3", title: "Return", body: "At the end of the shift, scan again and tap Return. If something is broken, report the fault and it can't be handed out until a manager clears it." },
];

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-4">
        <span className="text-xl font-bold text-brand-700">{SITE_NAME}</span>
        <nav aria-label="Account" className="flex items-center gap-2">
          <Link href="/login" className="btn btn-secondary">Manager log in</Link>
        </nav>
      </header>

      <main id="main" className="flex-1">
        <section className="mx-auto max-w-5xl px-4 py-12 text-center sm:py-20">
          <h1 className="text-4xl font-extrabold tracking-tight text-brand-900 sm:text-6xl">{TAGLINE}</h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-700">
            Know who has the phone, the radio or the medication room key, on every shift. Built for Australian residential aged care.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href={`mailto:${CONTACT_EMAIL}?subject=AssetTap%20pilot`} className="btn btn-primary">Ask about the pilot</a>
            <Link href="/signup" className="btn btn-secondary">Manager sign up</Link>
          </div>
        </section>

        <section aria-labelledby="how" className="bg-white py-12">
          <div className="mx-auto max-w-5xl px-4">
            <h2 id="how" className="text-center text-2xl font-bold">How it works</h2>
            <ol className="mt-8 grid gap-4 sm:grid-cols-3">
              {steps.map((s) => (
                <li key={s.n} className="card">
                  <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-100 font-bold text-brand-700">{s.n}</span>
                  <h3 className="mt-3 text-lg font-semibold">{s.title}</h3>
                  <p className="mt-1 text-slate-700">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="managers" className="mx-auto max-w-5xl px-4 py-12">
          <h2 id="managers" className="text-2xl font-bold">For the manager</h2>
          <ul className="mt-4 grid gap-3 text-slate-700 sm:grid-cols-2">
            <li className="card">A live board of every item: available, checked out, overdue or faulty, and who has it.</li>
            <li className="card">Printable QR labels, a full history you can filter and export, and a personal PIN for every staff member.</li>
            <li className="card">Overdue flags based on your own threshold, shown in your local time.</li>
            <li className="card">An optional shared tablet for the ward, set up with a one-time link you can switch off at any time.</li>
          </ul>
        </section>

        <section aria-labelledby="pricing" className="bg-white py-12">
          <div className="mx-auto max-w-md px-4 text-center">
            <h2 id="pricing" className="text-2xl font-bold">Pricing</h2>
            <div className="card mt-4">
              <p className="text-2xl font-bold text-brand-700">Pilot: contact us</p>
              <p className="mt-2 text-slate-700">We are working with a small number of care homes. Get in touch and we will set you up.</p>
              <a className="btn btn-primary mt-4" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-slate-100 py-6 text-center text-sm text-slate-600">
        <p>
          <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          {" · "}<Link className="underline" href="/privacy">Privacy (draft)</Link>
          {" · "}<Link className="underline" href="/terms">Terms (draft)</Link>
        </p>
        <p className="mt-1">© {new Date().getFullYear()} {SITE_NAME}</p>
      </footer>
    </div>
  );
}
