import type { Metadata } from "next";
import Link from "next/link";
import { Alert, PageHeader } from "@/components/ui";
import { redactNoteAction } from "@/app/manage/actions";
import { getManagerContext } from "@/lib/auth";
import { parseHistoryFilters, queryEvents, TYPE_LABEL, whoLabel } from "@/lib/history";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "History" };
const LIMIT = 200;

export default async function History({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const filters = parseHistoryFilters(await searchParams);
  const { supabase, facility } = await getManagerContext();
  const [{ rows, error }, assets, staff] = await Promise.all([
    queryEvents(supabase, facility.id, facility.timezone, filters, LIMIT),
    supabase.from("assets").select("id, name").eq("facility_id", facility.id).order("name"),
    supabase.from("staff").select("id, display_name").eq("facility_id", facility.id).order("display_name"),
  ]);
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <>
      <PageHeader title="History"
        intro={`Collections, returns and changes, newest first. Records are kept for your audit history. Times are in ${facility.timezone.replaceAll("_", " ")}.`}
        actions={<a className="btn btn-secondary" href={`/manage/history/export${qs ? `?${qs}` : ""}`}>Download CSV</a>}
      />
      {(assets.error || staff.error) && <Alert tone="warning" className="mb-4">Some filter choices couldn’t be loaded. Refresh the page to try again.</Alert>}
      <form method="get" className="card mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 [&>div]:min-w-0" aria-label="Filter history">
        <div><label className="label" htmlFor="from">From date</label><input id="from" type="date" name="from" defaultValue={filters.from} className="field" /></div>
        <div><label className="label" htmlFor="to">To date</label><input id="to" type="date" name="to" defaultValue={filters.to} className="field" /></div>
        <div><label className="label" htmlFor="asset">Item</label>
          <select id="asset" name="asset" defaultValue={filters.asset ?? ""} className="field"><option value="">All items</option>{assets.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <div><label className="label" htmlFor="staff">Staff member</label>
          <select id="staff" name="staff" defaultValue={filters.staff ?? ""} className="field"><option value="">Everyone</option>{staff.data?.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}</select></div>
        <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-4"><button className="btn btn-primary">Filter</button><Link className="btn btn-secondary" href="/manage/history">Clear</Link></div>
      </form>

      {error ? <Alert tone="danger">History couldn’t be loaded. Refresh the page to try again.</Alert> : rows.length === 0 ? (
        <p className="card text-slate-700">No history matches those filters.</p>
      ) : (
        <div className="xl:rounded-xl xl:border xl:border-slate-200 xl:bg-white">
          <table role="table" className="block w-full text-left xl:table xl:table-fixed">
            <caption className="sr-only">Event history</caption>
            <thead role="rowgroup" className="sr-only bg-slate-100 text-sm text-slate-700 xl:not-sr-only xl:table-header-group">
              <tr role="row">
                <th role="columnheader" scope="col" className="w-[19%] p-3">When</th>
                <th role="columnheader" scope="col" className="w-[22%] p-3">Item</th>
                <th role="columnheader" scope="col" className="w-[15%] p-3">What</th>
                <th role="columnheader" scope="col" className="w-[16%] p-3">Who</th>
                <th role="columnheader" scope="col" className="p-3">Note</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="grid gap-3 xl:table-row-group xl:divide-y xl:divide-slate-200">
              {rows.map((e) => (
                <tr key={e.id} role="row" className="grid grid-cols-2 items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 xl:table-row xl:border-0 xl:align-top">
                  <td role="cell" className="order-2 min-w-0 text-sm wrap-anywhere xl:p-3">
                    <span aria-hidden="true" className="block text-xs font-semibold text-slate-600 xl:hidden">When</span>
                    <time dateTime={e.created_at}>{formatInTimeZone(e.created_at, facility.timezone)}</time>
                  </td>
                  <th role="rowheader" scope="row" className="col-span-2 min-w-0 text-left font-semibold wrap-anywhere text-brand-900 xl:p-3">{e.asset_name}<span className="block font-mono text-sm font-normal text-slate-600">{e.short_code}</span></th>
                  <td role="cell" className="order-1 col-span-2 min-w-0 wrap-anywhere xl:p-3"><span className="inline-block rounded-md bg-brand-50 px-2 py-1 text-sm font-semibold text-brand-900">{TYPE_LABEL[e.type] ?? e.type}</span></td>
                  <td role="cell" className="order-3 min-w-0 text-sm wrap-anywhere xl:p-3">
                    <span aria-hidden="true" className="block text-xs font-semibold text-slate-600 xl:hidden">Who</span>
                    {whoLabel(e) || (e.by_manager ? "Manager" : "–")}{e.kiosk_name ? <span className="block text-sm text-slate-600">via {e.kiosk_name}</span> : null}
                  </td>
                  <td role="cell" className="order-4 col-span-2 min-w-0 text-sm wrap-anywhere max-xl:empty:hidden xl:p-3">
                    {e.note && <p><span aria-hidden="true" className="block text-xs font-semibold text-slate-600 xl:hidden">Note</span>{e.note}</p>}
                    {e.note && e.note !== "Note removed for privacy" && !e.type.startsWith("inspection_") ? (
                      <form action={redactNoteAction}><input type="hidden" name="id" value={e.id} /><input type="hidden" name="kind" value="event" />
                        <button className="inline-flex min-h-11 items-center text-left text-sm font-semibold text-red-800 underline underline-offset-4">Remove note<span className="sr-only"> on {e.asset_name}</span></button></form>) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === LIMIT && <p className="mt-3 text-sm text-slate-600">Showing the latest {LIMIT}. Narrow the dates, or download the CSV for more.</p>}
    </>
  );
}
