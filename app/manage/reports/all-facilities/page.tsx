import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui";
import { UpgradeNotice } from "@/components/UpgradeNotice";
import { getManagerContext } from "@/lib/auth";
import { loadOrgOperations, percent, sumOperations } from "@/lib/operations-report";
import { parseReportRange } from "@/lib/utilisation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "All facilities report" };

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <Card as="div"><p className="text-xs font-medium text-slate-700 sm:text-sm">{label}</p><p className="text-2xl font-semibold tabular-nums sm:text-3xl">{value}</p>{note && <p className="text-xs text-slate-600">{note}</p>}</Card>;
}

export default async function AllFacilitiesReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, orgId, facility, can } = await getManagerContext();
  const sp = await searchParams;
  const range = parseReportRange(sp, facility.timezone);
  const { rows, error } = await loadOrgOperations(supabase, orgId, range.from, range.to);
  const t = sumOperations(rows);
  if (error && /is not included in your/i.test(error.message)) return (<><PageHeader title="All facilities report" /><UpgradeNotice featureKey="all_facilities_report" returnTo="/manage/reports/all-facilities" flash={sp} feature="All facilities report" what="The all-facilities report shows the operations report for every facility side by side." canUpgrade={can("manage_billing")} /></>);
  return (
    <>
      <PageHeader title="All facilities report" intro="Operations counts for every facility, side by side. Counts only: no names and no individual records. Each facility's days follow its own time zone." />
      <p className="mb-3"><Link className="underline" href="/manage/reports/operations">Back to this facility&apos;s operations report</Link></p>
      <form method="get" className="card mb-4 flex flex-wrap items-end gap-3">
        <div><label htmlFor="from" className="label">From</label><input id="from" name="from" type="date" defaultValue={range.from} className="field" /></div>
        <div><label htmlFor="to" className="label">To (included)</label><input id="to" name="to" type="date" defaultValue={range.to} className="field" /></div>
        <button className="btn btn-primary">Show</button>
        <a className="btn btn-secondary" href={`/manage/reports/all-facilities/export?from=${range.from}&to=${range.to}`}>Download CSV</a>
      </form>
      {error ? <Alert tone="danger">This report is for owners and administrators, or the range is too long (up to 400 days).</Alert>
        : rows.length === 0 ? <EmptyState title="No facilities to show" /> : (
        <div className="space-y-6">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3" aria-label="Totals across all facilities">
            <li><Stat label="Inspections finished" value={t.insp_runs} note={`${t.insp_failed} failed`} /></li>
            <li><Stat label="Tasks done on time" value={t.tasks_total === 0 ? "–" : `${percent(t.tasks_done - t.tasks_late, t.tasks_total)}%`} note={`${t.tasks_missed} missed of ${t.tasks_total}`} /></li>
            <li><Stat label="In quarantine now" value={t.q_open} note={`${t.q_placed} placed in the period`} /></li>
            <li><Stat label="Repair jobs open now" value={t.jobs_open} note={`${t.jobs_opened} opened, ${t.jobs_done} done`} /></li>
          </ul>
          <div className="record-table-frame"><table role="table" className="record-table w-full text-left text-sm"><caption className="sr-only">Operations by facility</caption>
            <thead role="rowgroup" className="bg-slate-100"><tr role="row">{["Facility", "Inspections", "Failed", "Tasks on time", "Missed", "Quarantined now", "Repairs open"].map((h) => <th role="columnheader" key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
            <tbody role="rowgroup" className="divide-y divide-slate-200">{rows.map((x) => (
              <tr role="row" key={x.facility_id}><th role="rowheader" scope="row" className="p-2 font-semibold">{x.name}</th><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Inspections</span>{x.report.inspections.runs}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Failed</span>{x.report.inspections.failed}</td>
                <td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Tasks on time</span>{x.report.tasks.total === 0 ? "–" : `${percent(x.report.tasks.done - x.report.tasks.done_late, x.report.tasks.total)}%`}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Missed</span>{x.report.tasks.missed}</td>
                <td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Quarantined now</span>{x.report.quarantine.open_now}</td><td role="cell" className="p-2 tabular-nums"><span className="record-label" aria-hidden="true">Repairs open</span>{x.report.jobs.open_now}</td></tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
    </>
  );
}
