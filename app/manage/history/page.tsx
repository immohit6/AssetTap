import type { Metadata } from "next";
import Link from "next/link";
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
  const [{ rows }, assets, staff] = await Promise.all([
    queryEvents(supabase, facility.id, facility.timezone, filters, LIMIT),
    supabase.from("assets").select("id, name").eq("facility_id", facility.id).order("name"),
    supabase.from("staff").select("id, display_name").eq("facility_id", facility.id).order("display_name"),
  ]);
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">History</h1>
          <p className="text-slate-600">Every collection, return and change, newest first. Records can&apos;t be edited or deleted. Times are in {facility.timezone}.</p>
        </div>
        <a className="btn btn-secondary" href={`/manage/history/export${qs ? `?${qs}` : ""}`}>Download CSV</a>
      </div>

      <form method="get" className="card mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
        <div><label className="label" htmlFor="from">From date</label><input id="from" type="date" name="from" defaultValue={filters.from} className="field" /></div>
        <div><label className="label" htmlFor="to">To date</label><input id="to" type="date" name="to" defaultValue={filters.to} className="field" /></div>
        <div><label className="label" htmlFor="asset">Item</label>
          <select id="asset" name="asset" defaultValue={filters.asset ?? ""} className="field"><option value="">All items</option>{assets.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <div><label className="label" htmlFor="staff">Staff member</label>
          <select id="staff" name="staff" defaultValue={filters.staff ?? ""} className="field"><option value="">Everyone</option>{staff.data?.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}</select></div>
        <div className="flex gap-2"><button className="btn btn-primary">Filter</button><Link className="btn btn-secondary" href="/manage/history">Clear</Link></div>
      </form>

      {rows.length === 0 ? <p className="card text-slate-700">No history matches those filters.</p> : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[40rem] text-left">
            <caption className="sr-only">Event history</caption>
            <thead className="bg-slate-100 text-sm text-slate-700"><tr><th scope="col" className="p-3">When</th><th scope="col" className="p-3">Item</th><th scope="col" className="p-3">What</th><th scope="col" className="p-3">Who</th><th scope="col" className="p-3">Note</th></tr></thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap p-3">{formatInTimeZone(e.created_at, facility.timezone)}</td>
                  <th scope="row" className="p-3 font-semibold">{e.asset_name}<span className="block font-mono text-sm font-normal text-slate-600">{e.short_code}</span></th>
                  <td className="p-3">{TYPE_LABEL[e.type] ?? e.type}</td>
                  <td className="p-3">{whoLabel(e) || (e.by_manager ? "Manager" : "–")}{e.kiosk_name ? <span className="block text-sm text-slate-600">via {e.kiosk_name}</span> : null}</td>
                  <td className="p-3">{e.note ?? ""}
                    {e.note && e.note !== "Note removed for privacy" && !e.type.startsWith("inspection_") ? (
                      <form action={redactNoteAction} className="mt-1"><input type="hidden" name="id" value={e.id} /><input type="hidden" name="kind" value="event" />
                        <button className="text-sm font-semibold text-red-800 underline">Remove note<span className="sr-only"> on {e.asset_name}</span></button></form>) : null}</td>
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
