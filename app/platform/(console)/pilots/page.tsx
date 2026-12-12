import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { platformWhen, requirePlatform } from "@/lib/platform";

export const metadata: Metadata = { title: "Pilots", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

interface Pilot { org_id: string; name: string; created_at: string; days_in_pilot: number; facilities: number; assets: number; staff: number; events_14_days: number; last_activity: string | null; grants: number; suspended: boolean }

/** Organisations on the free pilot plan and how much they are really using AssetTap. Counts only. */
export default async function PilotsPage() {
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_pilot_overview");
  if (error) return <Alert tone="danger">Could not load pilots. Please try again.</Alert>;
  const rows = (data ?? []) as unknown as Pilot[];
  return (
    <>
      <PageHeader title="Pilots" intro="Organisations on the pilot plan. 'Quiet' means no collects, returns or faults in the last 14 days: a good moment to phone them. Open one to add a note or an override." />
      {rows.length === 0 ? <EmptyState title="No organisations are on the pilot plan" /> : (
        <Card><div className="record-table-frame"><table role="table" className="record-table w-full text-left text-sm">
          <caption className="sr-only">Pilot organisations and their use</caption>
          <thead role="rowgroup"><tr role="row" className="border-b border-slate-300 text-slate-700"><th role="columnheader" scope="col" className="py-2 pr-3">Organisation</th><th role="columnheader" scope="col" className="pr-3">Days</th><th role="columnheader" scope="col" className="pr-3">Facilities</th><th role="columnheader" scope="col" className="pr-3">Equipment</th><th role="columnheader" scope="col" className="pr-3">Staff</th><th role="columnheader" scope="col" className="pr-3">Events (14 days)</th><th role="columnheader" scope="col" className="pr-3">Extra access</th><th role="columnheader" scope="col">Last activity</th></tr></thead>
          <tbody role="rowgroup">{rows.map((r) => (
            <tr role="row" key={r.org_id} className="border-b border-slate-200 align-top">
              <th role="rowheader" scope="row" className="py-2 pr-3 font-medium"><Link className="underline" href={`/platform/organisations/${r.org_id}`}>{r.name}</Link> {r.suspended && <Badge tone="danger">Suspended</Badge>} {r.events_14_days === 0 && r.days_in_pilot > 14 && <Badge tone="warning">Quiet</Badge>}</th>
              <td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Days</span>{r.days_in_pilot}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Facilities</span>{r.facilities}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Equipment</span>{r.assets}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Staff</span>{r.staff}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Events (14 days)</span>{r.events_14_days}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Extra access</span>{r.grants}</td>
              <td role="cell" className="text-slate-700"><span className="record-label" aria-hidden="true">Last activity</span>{r.last_activity ? platformWhen(r.last_activity) : "None yet"}</td>
            </tr>))}</tbody></table></div></Card>
      )}
    </>
  );
}
