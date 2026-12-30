import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { firstName } from "@/lib/account";
import { getManagerContext } from "@/lib/auth";
import { markOnboardingAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Welcome to Asset Tap" };

interface Onboarding { steps: { key: string; done: boolean }[]; done: number; total: number; welcome_seen: boolean; completed: boolean }

const FEATURES = [
  { title: "Track your equipment", body: "See which phones, radios, keys and tablets are in use, who signed them out, and when they are due back." },
  { title: "Improve staff accountability", body: "Staff sign equipment in and out with their own details, so every collection and return has a name and a time." },
  { title: "Reduce missing equipment", body: "Overdue items stand out on the live board, so you can follow up before the shift ends." },
  { title: "Manage damaged equipment", body: "Staff report faults when they return an item; it is taken out of use until it is repaired." },
  { title: "Simplify facility operations", body: "Shift readiness, handover and history in one place, without spreadsheets or sign-out sheets." },
];

/** The seven steps, in order. `manual` steps are ticked by the manager; the rest tick themselves from real data. */
const STEPS: { key: string; title: string; body: string; href: string; cta: string; manual?: boolean }[] = [
  { key: "facility", title: "Configure your facility", body: "Check your facility name, time zone and shift times.", href: "/manage/settings", cta: "Open settings", manual: true },
  { key: "staff", title: "Add your staff", body: "Add staff one by one or import a spreadsheet. Staff don't need accounts.", href: "/manage/staff", cta: "Add staff" },
  { key: "equipment", title: "Add your equipment", body: "Add the phones, radios, keys and tablets you want to track.", href: "/manage/assets", cta: "Add equipment" },
  { key: "labels", title: "Generate QR labels", body: "Print a QR label for each item and stick it on.", href: "/manage/labels", cta: "Print labels", manual: true },
  { key: "allocation", title: "Configure allocation rules", body: "Choose who may take which equipment and when it is due back.", href: "/manage/equipment", cta: "Set rules", manual: true },
  { key: "kiosk", title: "Set up a kiosk tablet or docking station (if you use one)", body: "Optional. A shared tablet lets staff sign equipment in and out in one place.", href: "/manage/kiosks", cta: "Set up a tablet", manual: true },
  { key: "tracking", title: "Begin tracking", body: "Ask a staff member to scan a label and collect an item. This step ticks itself.", href: "/manage", cta: "Open live board" },
];

export default async function WelcomePage() {
  const { supabase, orgId, facility, user, can } = await getManagerContext();
  const { data } = await supabase.rpc("get_onboarding", { p_org: orgId, p_facility: facility.id });
  const ob = (data ?? { steps: [], done: 0, total: 7, welcome_seen: false, completed: false }) as Onboarding;
  const doneOf = (k: string) => ob.steps.find((s) => s.key === k)?.done ?? false;
  const name = firstName(user.user_metadata as Record<string, unknown> | undefined);
  const canEdit = can("manage_assets") || can("manage_staff");
  const pct = ob.total ? Math.round((ob.done / ob.total) * 100) : 0;
  return (
    <div className="space-y-8">
      <section className="rounded-2xl bg-gradient-to-br from-brand-700 to-brand-900 px-5 py-10 text-white shadow-lg sm:px-10">
        <h1 className="text-3xl font-bold sm:text-4xl">Welcome to Asset Tap{name ? `, ${name}` : ""}.</h1>
        <p className="mt-3 text-xl font-semibold text-brand-100">Less time chasing equipment. More time caring.</p>
        <p className="mt-4 max-w-2xl text-brand-50">Asset Tap gives you a smarter way to manage your facility&apos;s equipment, improve staff accountability and keep essential assets where they belong.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <form action={markOnboardingAction} className="max-w-full"><input type="hidden" name="step" value="welcome" /><input type="hidden" name="go" value="start" />
            <SubmitButton className="btn bg-white text-brand-900 hover:bg-brand-50 focus-visible:outline-white!" pendingText="One moment…">Get started</SubmitButton></form>
          <form action={markOnboardingAction} className="max-w-full"><input type="hidden" name="step" value="welcome" /><input type="hidden" name="go" value="explore" />
            <SubmitButton className="btn border border-white/70 bg-transparent text-white hover:bg-white/10" pendingText="One moment…">Explore Asset Tap</SubmitButton></form>
          <Link href="/help/getting-started" className="btn border border-white/70 bg-transparent text-center text-white hover:bg-white/10">View getting-started guide</Link>
        </div>
      </section>

      <section aria-labelledby="features-title">
        <h2 id="features-title" className="sr-only">What Asset Tap does</h2>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {FEATURES.map((f) => (
            <li key={f.title} className="card h-full"><h3 className="font-semibold text-brand-900">{f.title}</h3><p className="mt-2 text-sm text-slate-700">{f.body}</p></li>
          ))}
        </ul>
      </section>

      <section id="checklist" aria-labelledby="checklist-title" className="card @container">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="checklist-title" className="text-2xl font-bold">Getting started checklist</h2>
          <p className="font-medium text-slate-700">{ob.done} of {ob.total} done</p>
        </div>
        <div className="mt-3 h-3 w-full rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Setup progress">
          <div className="h-3 rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
        </div>
        <ol className="mt-6 space-y-3">
          {STEPS.map((s, i) => {
            const done = doneOf(s.key);
            return (
              <li key={s.key} className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-3 rounded-xl border p-3 sm:p-4 @2xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,16rem)] ${done ? "border-green-200 bg-green-50" : "border-slate-200"}`}>
                <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-bold ${done ? "bg-green-600 text-white" : "bg-slate-200 text-slate-700"}`}>{done ? "✓" : i + 1}</span>
                <div className="min-w-0">
                  <h3 className="font-semibold">{s.title} <span className="sr-only">{done ? "(done)" : "(to do)"}</span></h3>
                  <p className="text-sm text-slate-700">{s.body}</p>
                </div>
                <div className="col-start-2 flex min-w-0 flex-wrap gap-2 @2xl:col-start-3 @2xl:row-start-1 @2xl:justify-end">
                  <Link href={s.href} className="btn btn-secondary text-center">{s.cta}</Link>
                  {s.manual && !done && canEdit && (
                    <form action={markOnboardingAction} className="max-w-full"><input type="hidden" name="step" value={s.key} />
                      <SubmitButton className="btn btn-secondary" pendingText="Saving…">Mark done</SubmitButton></form>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {!ob.completed && canEdit && (
          <form action={markOnboardingAction} className="mt-4"><input type="hidden" name="step" value="completed" /><input type="hidden" name="go" value="explore" />
            <SubmitButton className="text-sm underline" pendingText="Saving…">I&apos;m all set up, hide this guide</SubmitButton></form>
        )}
      </section>
    </div>
  );
}
