import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Card, PageHeader } from "@/components/ui";
import { UpgradeNotice } from "@/components/UpgradeNotice";
import { getManagerContext } from "@/lib/auth";
import { loadOperations, percent } from "@/lib/operations-report";
import { ReportRange } from "@/components/ReportRange";
import { localToday, parseReportRange } from "@/lib/utilisation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Operations report" };

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <Card as="div"><p className="text-xs font-medium text-slate-700 sm:text-sm">{label}</p><p className="text-2xl font-semibold tabular-nums sm:text-3xl">{value}</p>{note && <p className="text-xs text-slate-600">{note}</p>}</Card>;
}

export default async function OperationsReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, facility, facilities, can } = await getManagerContext();
  const sp = await searchParams;
  const range = parseReportRange(sp, facility.timezone);
  const today = localToday(facility.timezone);
  const { report: r, error } = await loadOperations(supabase, facility.id, range);
  if (error && /is not included in your/i.test(error.message)) return (<><PageHeader title="Operations report" /><UpgradeNotice featureKey="operations_report" returnTo="/manage/reports/operations" flash={sp} feature="Operations report" what="The operations report counts inspections, tasks, quarantine and repair jobs for a facility, with a CSV download." canUpgrade={can("manage_billing")} /></>);
  return (
    <>
      <PageHeader title="Operations report" intro={`Inspections, recurring tasks, quarantine and repair jobs at ${facility.name}. These are counts, not rankings of people. Days follow ${facility.timezone}.`} />
      <p className="mb-3"><Link className="underline" href="/manage/reports">Back to the equipment use report</Link>{facilities.length > 1 && <> · <Link className="underline" href="/manage/reports/all-facilities">All facilities (owners and administrators)</Link></>}</p>
      <ReportRange range={range} today={today} exportHref={`/manage/reports/operations/export?from=${range.from}&to=${range.to}`} />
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
              <div className="record-table-frame mt-3"><table role="table" className="record-table w-full text-left text-sm"><caption className="sr-only">Inspections by plan</caption>
                <thead role="rowgroup" className="bg-slate-100"><tr role="row"><th role="columnheader" scope="col" className="p-2">Plan</th><th role="columnheader" scope="col" className="p-2">Kind</th><th role="columnheader" scope="col" className="p-2">Finished</th><th role="columnheader" scope="col" className="p-2">Passed</th><th role="columnheader" scope="col" className="p-2">Failed</th></tr></thead>
                <tbody role="rowgroup" className="divide-y divide-slate-200">{r.inspections.by_plan.map((p) => <tr role="row" key={`${p.title}-${p.plan_type}`}><th role="rowheader" scope="row" className="p-2 font-semibold">{p.title}</th><td role="cell" className="p-2"><span className="record-label" aria-hidden="true">Kind</span>{p.plan_type}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Finished</span>{p.runs}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Passed</span>{p.passed}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Failed</span>{p.failed}</td></tr>)}</tbody>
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
              <div className="record-table-frame mt-3"><table role="table" className="record-table w-full text-left text-sm"><caption className="sr-only">Tasks by schedule</caption>
                <thead role="rowgroup" className="bg-slate-100"><tr role="row"><th role="columnheader" scope="col" className="p-2">Task</th><th role="columnheader" scope="col" className="p-2">Due</th><th role="columnheader" scope="col" className="p-2">Done</th><th role="columnheader" scope="col" className="p-2">Late</th><th role="columnheader" scope="col" className="p-2">Missed</th><th role="columnheader" scope="col" className="p-2">Skipped</th></tr></thead>
                <tbody role="rowgroup" className="divide-y divide-slate-200">{r.tasks.by_schedule.map((s) => <tr role="row" key={s.title}><th role="rowheader" scope="row" className="p-2 font-semibold">{s.title}</th><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Due</span>{s.total}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Done</span>{s.done}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Late</span>{s.done_late}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Missed</span>{s.missed}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Skipped</span>{s.skipped}</td></tr>)}</tbody>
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
