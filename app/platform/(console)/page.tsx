import Link from "next/link";
import { Flash } from "@/components/Flash";
import { Alert, Badge, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { platformWhen, requirePlatform } from "@/lib/platform";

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
  const d = (dash.error ? null : dash.data ?? null) as Dashboard | null;
  const rows = (data ?? []) as OrgRow[];
  return (
    <>
      <PageHeader
        title="Business overview"
        intro="See equipment use, subscription status and accounts that may need follow-up."
        actions={<LinkButton href="/platform/clients/new" variant="primary">Set up a client</LinkButton>}
      />
      <Flash ok={sp.ok} />
      {d ? (
        <div className="mb-8 grid gap-4">
          <section aria-labelledby="business-activity">
            <h2 id="business-activity" className="mb-3 text-lg font-semibold text-slate-900">Platform activity</h2>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                ["Organisations", d.organisations],
                ["Active facilities", d.facilities],
                ["Equipment tracked", d.assets],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3">
                  <dt className="text-sm font-medium text-slate-700">{label}</dt>
                  <dd className="mt-1 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">{metric(value)}</dd>
                </div>
              ))}
            </dl>
          </section>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Customer follow-up">
              <dl className="divide-y divide-slate-200">
                <Metric label="Payments overdue" value={d.past_due} />
                <Metric label="Suspended accounts" value={d.suspended} />
                <Metric label="Quiet for 14 days" value={d.quiet_14_days} />
              </dl>
              <LinkButton href="/platform/revenue" className="mt-3">View revenue</LinkButton>
            </Card>
            <Card title="Access and exceptions">
              <dl className="divide-y divide-slate-200">
                <Metric label="Extra access active" value={d.grants_active} />
                <Metric label="Extra access ending within 14 days" value={d.grants_ending_14_days} />
                <Metric label="Organisation overrides" value={d.overrides_active} />
              </dl>
              <LinkButton href="/platform/grants" className="mt-3">Review extra access</LinkButton>
            </Card>
          </div>
          {d.by_plan && Object.keys(d.by_plan).length > 0 && (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2 text-sm text-slate-700">
              <p className="font-semibold">Organisations by plan</p>
              <ul className="flex flex-wrap gap-2" role="list">
                {Object.entries(d.by_plan).map(([plan, count]) => <li key={plan}><Badge>{plan.replaceAll("_", " ")} · {metric(count)}</Badge></li>)}
              </ul>
            </div>
          )}
        </div>
      ) : <Alert tone="warning" className="mb-6">Business metrics are unavailable. Refresh the page to try again.</Alert>}
      <section aria-labelledby="organisation-list">
        <header className="mb-3">
          <h2 id="organisation-list" className="text-xl font-bold text-slate-900">Organisations</h2>
          <p className="mt-1 text-sm text-slate-700">Activity counts and subscription status. Each view is recorded in the audit history.</p>
        </header>
      {error ? <Alert tone="danger">Could not load the organisations. Refresh the page to try again.</Alert> : rows.length === 0 ? <EmptyState title="No organisations yet" action={<LinkButton href="/platform/clients/new">Set up a client</LinkButton>} /> : (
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
                    <td role="cell" className="text-slate-700"><span className="record-label" aria-hidden="true">Last activity</span>{r.last_activity ? platformWhen(r.last_activity) : "No activity yet"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      </section>
    </>
  );
}

function metric(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-AU") : "Unavailable";
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2 text-sm">
      <dt className="text-slate-700">{label}</dt>
      <dd className="font-semibold text-slate-900 tabular-nums">{metric(value)}</dd>
    </div>
  );
}
