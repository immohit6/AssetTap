import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface OrgRow { org_id: string; name: string; created_at: string; plan_key: string; status: string; facilities: number; assets: number; staff: number; out_now: number; last_activity: string | null }

/**
 * For the people who run AssetTap. Anyone else, including customers and signed-out visitors' look-alikes, gets an ordinary
 * "not found". The database decides (platform_admins + verified authenticator + signed in with its code); this page only displays.
 */
export default async function PlatformPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: ok } = await supabase.rpc("is_platform_admin");
  if (ok !== true) notFound();
  const { data, error } = await supabase.rpc("platform_overview");
  if (error) return <Alert tone="danger">Could not load the overview. Please try again.</Alert>;
  const rows = (data ?? []) as OrgRow[];
  const when = (v: string | null) => (v ? new Date(v).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" }) : "No activity yet");
  return (
    <>
      <PageHeader title="Organisations" intro="Counts and plan state only. No staff names, Employee IDs, email addresses or equipment names are shown here. Each look at this page is logged." />
      <Flash ok={sp.ok} />
      <p className="mb-4"><Link className="btn btn-primary" href="/platform/clients/new">Set up a client</Link></p>
      {rows.length === 0 ? <EmptyState title="No organisations yet" /> : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left">
              <caption className="sr-only">Organisations, their plan and how much they use</caption>
              <thead><tr className="border-b border-slate-300 text-sm text-slate-700">
                <th scope="col" className="py-2 pr-3">Organisation</th><th scope="col" className="pr-3">Plan</th><th scope="col" className="pr-3">Facilities</th>
                <th scope="col" className="pr-3">Equipment</th><th scope="col" className="pr-3">Staff</th><th scope="col" className="pr-3">Out now</th><th scope="col">Last activity</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.org_id} className="border-b border-slate-200 align-top">
                    <th scope="row" className="py-2 pr-3 font-medium">{r.name}</th>
                    <td className="pr-3">{r.plan_key} <Badge tone={r.status === "active" || r.status === "none" ? "info" : r.status === "trialing" ? "info" : "warning"}>{r.status === "none" ? "pilot" : r.status.replace("_", " ")}</Badge></td>
                    <td className="pr-3">{r.facilities}</td><td className="pr-3">{r.assets}</td><td className="pr-3">{r.staff}</td><td className="pr-3">{r.out_now}</td>
                    <td className="text-slate-700">{when(r.last_activity)}</td>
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
