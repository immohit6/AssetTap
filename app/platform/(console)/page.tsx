import Link from "next/link";
import { Flash } from "@/components/Flash";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requirePlatform } from "@/lib/platform";

export const dynamic = "force-dynamic";

interface Dashboard { organisations: number; facilities: number; assets: number; by_plan: Record<string, number>; by_status: Record<string, number>; suspended: number; past_due: number; quiet_14_days: number; grants_active: number; grants_ending_14_days: number; overrides_active: number }
interface OrgRow { org_id: string; name: string; created_at: string; plan_key: string; status: string; facilities: number; assets: number; staff: number; out_now: number; last_activity: string | null }

/**
 * For the people who run AssetTap. Anyone else, including customers and signed-out visitors' look-alikes, gets an ordinary
 * "not found". The database decides (platform_admins + verified authenticator + signed in with its code); this page only displays.
 */
export default async function PlatformPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const [{ data, error }, dash] = await Promise.all([supabase.rpc("platform_overview"), supabase.rpc("platform_dashboard")]);
  const d = (dash.data ?? null) as Dashboard | null;
  if (error) return <Alert tone="danger">Could not load the overview. Please try again.</Alert>;
  const rows = (data ?? []) as OrgRow[];
  const when = (v: string | null) => (v ? new Date(v).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" }) : "No activity yet");
  return (
    <>
      <PageHeader title="Organisations" intro="Counts and plan state only. No staff names, Employee IDs, email addresses or equipment names are shown here. Each look at this page is logged." />
      <Flash ok={sp.ok} />
      {d && (
        <section aria-label="Business at a glance" className="mb-6">
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {[["Organisations", d.organisations], ["Facilities", d.facilities], ["Equipment tracked", d.assets], ["Payment overdue", d.past_due], ["Suspended", d.suspended],
              ["Quiet for 14 days", d.quiet_14_days], ["Extra access active", d.grants_active], ["Ending within 14 days", d.grants_ending_14_days], ["Organisation overrides", d.overrides_active]].map(([k, v]) => (
              <div key={String(k)} className="rounded-lg border border-slate-200 bg-white p-3"><p className="text-sm text-slate-600">{k}</p><p className="mt-1 text-2xl font-semibold">{v}</p></div>
            ))}
          </div>
          <p className="mt-2 text-sm text-slate-700">By plan: {Object.entries(d.by_plan).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}. Money is on the <Link className="underline" href="/platform/revenue">Revenue</Link> page.</p>
        </section>
      )}
      <p className="mb-4"><Link className="btn btn-primary" href="/platform/clients/new">Set up a client</Link></p>
      {rows.length === 0 ? <EmptyState title="No organisations yet" /> : (
        <Card>
          <div className="record-table-frame">
            <table role="table" className="record-table w-full text-left">
              <caption className="sr-only">Organisations, their plan and how much they use</caption>
              <thead role="rowgroup"><tr role="row" className="border-b border-slate-300 text-sm text-slate-700">
                <th role="columnheader" scope="col" className="py-2 pr-3">Organisation</th><th role="columnheader" scope="col" className="pr-3">Plan</th><th role="columnheader" scope="col" className="pr-3">Facilities</th>
                <th role="columnheader" scope="col" className="pr-3">Equipment</th><th role="columnheader" scope="col" className="pr-3">Staff</th><th role="columnheader" scope="col" className="pr-3">Out now</th><th role="columnheader" scope="col">Last activity</th>
              </tr></thead>
              <tbody role="rowgroup">
                {rows.map((r) => (
                  <tr role="row" key={r.org_id} className="border-b border-slate-200 align-top">
                    <th role="rowheader" scope="row" className="py-2 pr-3 font-medium"><Link className="underline" href={`/platform/organisations/${r.org_id}`}>{r.name}</Link></th>
                    <td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Plan</span>{r.plan_key} <Badge tone={r.status === "active" || r.status === "none" ? "info" : "warning"}>{r.status === "none" ? "pilot" : r.status === "trialing" ? "legacy trial" : r.status === "incomplete" ? "awaiting payment" : r.status.replace("_", " ")}</Badge></td>
                    <td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Facilities</span>{r.facilities}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Equipment</span>{r.assets}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Staff</span>{r.staff}</td><td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Out now</span>{r.out_now}</td>
                    <td role="cell" className="text-slate-700"><span className="record-label" aria-hidden="true">Last activity</span>{when(r.last_activity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
