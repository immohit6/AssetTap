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
          <ul className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5" aria-label="Totals across your facilities">
            {([["Out now", "checked_out"], ["Overdue", "overdue"], ["Faulty", "faulty"], ["Missing", "missing"], ["Inspections due", "inspections_due"]] as const).map(([label, key]) => (
              <li key={key} className="card p-3"><p className="text-sm text-slate-700">{label}</p><p className="text-2xl font-semibold">{total(key)}</p></li>
            ))}
          </ul>
          <div className="space-y-3">
            {rows.map((r) => (
              <Card key={r.facility_id} as="article">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold">{r.name}</h2>
                    <p className="text-sm text-slate-700">{r.timezone} · {r.staff} active staff</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {r.overdue > 0 && <Badge tone="danger">{r.overdue} overdue</Badge>}
                    {r.faulty > 0 && <Badge tone="warning">{r.faulty} faulty</Badge>}
                    {r.missing > 0 && <Badge tone="danger">{r.missing} missing</Badge>}
                    {r.inspections_due > 0 && <Badge tone="warning">{r.inspections_due} inspection{r.inspections_due === 1 ? "" : "s"} due</Badge>}
                    {r.overdue + r.faulty + r.missing + r.inspections_due === 0 && <Badge tone="success">All clear</Badge>}
                  </div>
                </div>
                <p className="mt-2 text-slate-700">{r.available} available · {r.checked_out} out</p>
                <div className="mt-3">
                  {r.facility_id === facility.id ? <Link className="underline" href="/manage">Open live board (working here now)</Link> : (
                    <form action={switchFacilityAction}><input type="hidden" name="facilityId" value={r.facility_id} /><input type="hidden" name="returnTo" value="/manage" /><button className="btn btn-secondary min-h-10">Open this facility&apos;s board</button></form>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </>
  );
}
