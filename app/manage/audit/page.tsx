import type { Metadata } from "next";
import { AUDIT_LABEL, parseAuditFilters, queryAudit } from "@/lib/audit";
import { getManagerContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin log" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const filters = parseAuditFilters(await searchParams);
  const { supabase, facility } = await getManagerContext();
  const { rows } = await queryAudit(supabase, facility.id, facility.timezone, filters, 200);
  const exportQuery = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]).toString();
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Admin log</h1>
      <p className="mb-4 text-slate-700">Who changed staff, PINs and tablets, and when. This record can&apos;t be edited or deleted. PINs are never shown. Times are in {facility.timezone}.</p>
      <form method="get" className="card mb-4 flex flex-wrap items-end gap-3">
        <div><label htmlFor="f-action" className="label">What</label>
          <select id="f-action" name="action" defaultValue={filters.action ?? ""} className="field"><option value="">Everything</option>{Object.entries(AUDIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div><label htmlFor="f-from" className="label">From</label><input id="f-from" type="date" name="from" defaultValue={filters.from ?? ""} className="field" /></div>
        <div><label htmlFor="f-to" className="label">To</label><input id="f-to" type="date" name="to" defaultValue={filters.to ?? ""} className="field" /></div>
        <button className="btn btn-primary">Filter</button>
        <a className="btn btn-secondary" href={`/manage/audit/export${exportQuery ? `?${exportQuery}` : ""}`}>Download CSV</a>
      </form>
      {rows.length === 0 ? <p className="card text-slate-700">Nothing recorded yet.</p> : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[34rem] text-left">
            <caption className="sr-only">Administrative actions</caption>
            <thead className="bg-slate-100 text-sm text-slate-700"><tr><th scope="col" className="p-3">When</th><th scope="col" className="p-3">What</th><th scope="col" className="p-3">Detail</th><th scope="col" className="p-3">By</th></tr></thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap p-3">{formatInTimeZone(r.created_at, facility.timezone)}</td>
                  <th scope="row" className="p-3 font-semibold">{AUDIT_LABEL[r.action] ?? r.action}</th>
                  <td className="p-3">{r.detail ?? ""}</td>
                  <td className="p-3">{r.actor_email ?? "Manager"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
