import type { Metadata } from "next";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui";
import { platformWhen, requirePlatform } from "@/lib/platform";

export const metadata: Metadata = { title: "Audit history", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

interface Row { id: number; created_at: string; action: string; detail: string | null; previous_value: string | null; new_value: string | null; org_name: string | null; actor: string | null }
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/** Everything the platform team has done, searchable, with the value before and after. The log cannot be edited or deleted by anyone. Owner only; each search is logged. */
export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const q = one(sp.q).slice(0, 100), action = one(sp.action).slice(0, 50), from = DATE.test(one(sp.from)) ? one(sp.from) : "", to = DATE.test(one(sp.to)) ? one(sp.to) : "";
  const [res, acts] = await Promise.all([
    supabase.rpc("platform_audit_search", { p_text: q || null, p_action: action || null, p_from: from || null, p_to: to || null, p_limit: 200 }),
    supabase.rpc("platform_audit_actions"),
  ]);
  if (res.error) return <Alert tone="danger">Could not load the audit history. Please try again.</Alert>;
  const rows = (res.data ?? []) as unknown as Row[]; const actions = (acts.data ?? []) as unknown as string[];
  return (
    <>
      <PageHeader title="Audit history" intro="Newest first, up to 200 entries. Changes show the value before and after. Nobody can edit or delete this log." />
      <form method="get" className="card mb-4 flex flex-wrap items-end gap-3">
        <div><label htmlFor="q" className="label">Search</label><input id="q" name="q" defaultValue={q} maxLength={100} className="field" /></div>
        <div><label htmlFor="action" className="label">Kind of action</label>
          <select id="action" name="action" className="field" defaultValue={action}><option value="">All</option>{actions.map((a) => <option key={a} value={a}>{a.replace(/_/g, " ")}</option>)}</select></div>
        <div><label htmlFor="from" className="label">From</label><input id="from" name="from" type="date" defaultValue={from} className="field" /></div>
        <div><label htmlFor="to" className="label">To (included)</label><input id="to" name="to" type="date" defaultValue={to} className="field" /></div>
        <button className="btn btn-primary">Search</button>
      </form>
      {rows.length === 0 ? <EmptyState title="Nothing matches" /> : (
        <Card><div className="record-table-frame"><table role="table" className="record-table w-full text-left text-sm">
          <caption className="sr-only">Platform audit history</caption>
          <thead role="rowgroup"><tr role="row" className="border-b border-slate-300 text-slate-700"><th role="columnheader" scope="col" className="py-2 pr-3">When</th><th role="columnheader" scope="col" className="pr-3">Who</th><th role="columnheader" scope="col" className="pr-3">Action</th><th role="columnheader" scope="col" className="pr-3">Organisation</th><th role="columnheader" scope="col" className="pr-3">Before</th><th role="columnheader" scope="col" className="pr-3">After</th><th role="columnheader" scope="col">Detail</th></tr></thead>
          <tbody role="rowgroup">{rows.map((r) => (
            <tr role="row" key={r.id} className="border-b border-slate-200 align-top">
              <td role="cell" className="py-2 pr-3 whitespace-nowrap"><span className="record-label" aria-hidden="true">When</span>{platformWhen(r.created_at)}</td><td role="cell" className="pr-3 break-all"><span className="record-label" aria-hidden="true">Who</span>{r.actor ?? "System"}</td>
              <td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Action</span>{r.action.replace(/_/g, " ")}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Organisation</span>{r.org_name ?? "—"}</td>
              <td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Before</span>{r.previous_value ?? "—"}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">After</span>{r.new_value ?? "—"}</td><td role="cell" className="text-slate-700"><span className="record-label" aria-hidden="true">Detail</span>{r.detail ?? ""}</td>
            </tr>))}</tbody></table></div></Card>
      )}
    </>
  );
}
