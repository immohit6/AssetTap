import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { switchFacilityAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "All facilities" };

interface Row { facility_id: string; name: string; timezone: string; available: number; checked_out: number; faulty: number; missing: number; overdue: number; staff: number; inspections_due: number }

export default async function OverviewPage() {
  const { supabase, orgId, facility } = await getManagerContext();
  const { data, error } = await supabase.rpc("org_overview", { p_org: orgId });
  if (error) return <Alert tone="danger">Could not load the overview. Please try again.</Alert>;
  const rows = (data ?? []) as Row[];
  const total = (k: keyof Row) => rows.reduce((n, r) => n + Number(r[k]), 0);
  return (
    <>
      <PageHeader title="All facilities" intro="Counts for every facility you can see. Choose a facility to open its live board." />
      {rows.length === 0 ? <EmptyState title="No facilities to show" /> : (
        <>
          <ul className="mb-6 grid grid-cols-2 overflow-hidden rounded-2xl bg-brand-900 sm:grid-cols-5" aria-label="Totals across your facilities">
            {([["Out now", "checked_out", "text-white"], ["Overdue", "overdue", "text-[#ffb4ab]"], ["Faulty", "faulty", "text-[#fdd27a]"], ["Missing", "missing", "text-[#ffb4ab]"], ["Inspections due", "inspections_due", "text-[#fdd27a]"]] as const).map(([label, key, tone]) => (
              <li key={key} className="border-white/10 px-5 py-4 not-last:border-r max-sm:border-b">
                <p className="text-sm text-[#c4d5de]">{label}</p>
                <p className={`mt-1 font-display text-3xl font-extrabold tabular-nums ${tone}`}>{total(key)}</p>
              </li>
            ))}
          </ul>
          <div className="grid gap-4 md:grid-cols-2">
            {rows.map((r) => {
              const all = Number(r.available) + Number(r.checked_out) + Number(r.faulty) + Number(r.missing);
              const share = (n: number) => `${all > 0 ? (Number(n) / all) * 100 : 0}%`;
              return (
                <Card key={r.facility_id} as="article" className="flex flex-col gap-4 p-5!">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold">{r.name}</h2>
                      <p className="text-sm text-slate-700">{r.timezone} · {r.staff} active staff</p>
                    </div>
                    {r.facility_id === facility.id && <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700">Working here now</span>}
                  </div>
                  <div>
                    <div aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100">
                      <span className="bg-[#12a594]" style={{ width: share(r.available) }} />
                      <span className="bg-sky-600" style={{ width: share(r.checked_out) }} />
                      <span className="bg-amber-400" style={{ width: share(r.faulty) }} />
                      <span className="bg-red-700" style={{ width: share(r.missing) }} />
                    </div>
                    <p className="mt-2 text-slate-700">{r.available} available · {r.checked_out} out</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {r.overdue > 0 && <Badge tone="danger">{r.overdue} overdue</Badge>}
                    {r.faulty > 0 && <Badge tone="warning">{r.faulty} faulty</Badge>}
                    {r.missing > 0 && <Badge tone="danger">{r.missing} missing</Badge>}
                    {r.inspections_due > 0 && <Badge tone="warning">{r.inspections_due} inspection{r.inspections_due === 1 ? "" : "s"} due</Badge>}
                    {r.overdue + r.faulty + r.missing + r.inspections_due === 0 && <Badge tone="success">All clear</Badge>}
                  </div>
                  <div className="mt-auto">
                    {r.facility_id === facility.id ? <Link className="btn btn-primary" href="/manage">Open live board (working here now)</Link> : (
                      <form action={switchFacilityAction}><input type="hidden" name="facilityId" value={r.facility_id} /><input type="hidden" name="returnTo" value="/manage" /><button className="btn btn-secondary">Open this facility&apos;s board</button></form>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
