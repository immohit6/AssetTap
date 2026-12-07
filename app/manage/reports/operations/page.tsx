import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Card, PageHeader } from "@/components/ui";
import { UpgradeNotice } from "@/components/UpgradeNotice";
import { getManagerContext } from "@/lib/auth";
import { loadOperations, percent } from "@/lib/operations-report";
import { parseReportRange } from "@/lib/utilisation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Operations report" };

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <Card as="div"><p className="text-xs font-medium text-slate-700 sm:text-sm">{label}</p><p className="text-2xl font-semibold tabular-nums sm:text-3xl">{value}</p>{note && <p className="text-xs text-slate-600">{note}</p>}</Card>;
}

export default async function OperationsReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, facility, facilities, can } = await getManagerContext();
  const range = parseReportRange(await searchParams, facility.timezone);
  const { report: r, error } = await loadOperations(supabase, facility.id, range);
  if (error && /is not included in your/i.test(error.message)) return (<><PageHeader title="Operations report" /><UpgradeNotice feature="Operations report" what="The operations report counts inspections, tasks, quarantine and repair jobs for a facility, with a CSV download." canUpgrade={can("manage_billing")} /></>);
  return (
    <>
      <PageHeader title="Operations report" intro={`Inspections, recurring tasks, quarantine and repair jobs at ${facility.name}. These are counts, not rankings of people. Days follow ${facility.timezone}.`} />
      <p className="mb-3"><Link className="underline" href="/manage/reports">Back to the equipment use report</Link>{facilities.length > 1 && <> · <Link className="underline" href="/manage/reports/all-facilities">All facilities (owners and administrators)</Link></>}</p>
      <form method="get" className="card mb-4 flex flex-wrap items-end gap-3">
        <div><label htmlFor="from" className="label">From</label><input id="from" name="from" type="date" defaultValue={range.from} className="field" /></div>
        <div><label htmlFor="to" className="label">To (included)</label><input id="to" name="to" type="date" defaultValue={range.to} className="field" /></div>
        <button className="btn btn-primary">Show</button>
        <a className="btn btn-secondary" href={`/manage/reports/operations/export?from=${range.from}&to=${range.to}`}>Download CSV</a>
      </form>
      {error || !r ? <Alert tone="danger">The report could not be loaded. Choose a range of up to 400 days and try again.</Alert> : (
        <div className="space-y-6">
          <section aria-labelledby="h-insp"><h2 id="h-insp" className="mb-2 text-lg font-semibold">Inspections</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
              <Stat label="Finished by staff" value={r.inspections.runs} note={`${r.inspections.manager_records} recorded by managers`} />
              <Stat label="Passed" value={r.inspections.passed} note={`${percent(r.inspections.passed, r.inspections.runs)}% of staff inspections`} />
              <Stat label="Failed" value={r.inspections.failed} />
              <Stat label="With review items" value={r.inspections.flagged_runs} note={`${r.inspections.verified} verified, ${r.inspections.not_accepted} not accepted`} />
            </div>
            {r.inspections.by_plan.length > 0 && (
              <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[24rem] text-left text-sm"><caption className="sr-only">Inspections by plan</caption>
                <thead className="bg-slate-100"><tr><th scope="col" className="p-2">Plan</th><th scope="col" className="p-2">Kind</th><th scope="col" className="p-2">Finished</th><th scope="col" className="p-2">Passed</th><th scope="col" className="p-2">Failed</th></tr></thead>
                <tbody className="divide-y divide-slate-200">{r.inspections.by_plan.map((p) => <tr key={`${p.title}-${p.plan_type}`}><th scope="row" className="p-2 font-semibold">{p.title}</th><td className="p-2">{p.plan_type}</td><td className="p-2 tabular-nums">{p.runs}</td><td className="p-2 tabular-nums">{p.passed}</td><td className="p-2 tabular-nums">{p.failed}</td></tr>)}</tbody>
              </table></div>
            )}
          </section>

          <section aria-labelledby="h-task"><h2 id="h-task" className="mb-2 text-lg font-semibold">Recurring tasks</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
              <Stat label="Due in the period" value={r.tasks.total} note={`${r.tasks.open} still open`} />
              <Stat label="Done on time" value={r.tasks.total === 0 ? "–" : `${percent(r.tasks.done - r.tasks.done_late, r.tasks.total)}%`} note={`${r.tasks.done} done, ${r.tasks.done_late} late`} />
              <Stat label="Missed" value={r.tasks.missed} />
              <Stat label="Skipped by a manager" value={r.tasks.skipped} />
            </div>
            {r.tasks.by_schedule.length > 0 && (
              <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[28rem] text-left text-sm"><caption className="sr-only">Tasks by schedule</caption>
                <thead className="bg-slate-100"><tr><th scope="col" className="p-2">Task</th><th scope="col" className="p-2">Due</th><th scope="col" className="p-2">Done</th><th scope="col" className="p-2">Late</th><th scope="col" className="p-2">Missed</th><th scope="col" className="p-2">Skipped</th></tr></thead>
                <tbody className="divide-y divide-slate-200">{r.tasks.by_schedule.map((s) => <tr key={s.title}><th scope="row" className="p-2 font-semibold">{s.title}</th><td className="p-2 tabular-nums">{s.total}</td><td className="p-2 tabular-nums">{s.done}</td><td className="p-2 tabular-nums">{s.done_late}</td><td className="p-2 tabular-nums">{s.missed}</td><td className="p-2 tabular-nums">{s.skipped}</td></tr>)}</tbody>
              </table></div>
            )}
          </section>

          <section aria-labelledby="h-q"><h2 id="h-q" className="mb-2 text-lg font-semibold">Quarantine</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
              <Stat label="Placed" value={r.quarantine.placed} note={`${r.quarantine.minor} minor, ${r.quarantine.major} major, ${r.quarantine.safety} safety`} />
              <Stat label="Returned to service" value={r.quarantine.released} note={r.quarantine.released > 0 ? `${r.quarantine.avg_hours_held} hours held on average` : undefined} />
              <Stat label="In quarantine now" value={r.quarantine.open_now} />
            </div>
          </section>

          <section aria-labelledby="h-j"><h2 id="h-j" className="mb-2 text-lg font-semibold">Repair jobs</h2>
            <div className="grid grid-cols-3 gap-2 sm:gap-3"><Stat label="Opened" value={r.jobs.opened} /><Stat label="Done" value={r.jobs.done} /><Stat label="Open now" value={r.jobs.open_now} /></div>
          </section>
        </div>
      )}
    </>
  );
}
