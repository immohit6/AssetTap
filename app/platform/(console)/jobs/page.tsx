import type { Metadata } from "next";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { channelStatus } from "@/lib/notifications/channels";
import { platformWhen, requirePlatform } from "@/lib/platform";

export const metadata: Metadata = { title: "Scheduled job and delivery", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

interface Run { id: number; job: string; ok: boolean; created_at: string; detail: { name: string; ok: boolean; ms: number; error: string | null }[] }

const isStale = (iso: string | undefined) => !iso || Date.now() - Date.parse(iso) > 36 * 3_600_000;

/** Whether the daily job ran, which of its steps failed, and which delivery channels are really switched on. Owner only; reads only. */
export default async function JobsPage() {
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_job_runs", { p_limit: 14 });
  if (error) return <Alert tone="danger">Could not load job history. Please try again.</Alert>;
  const runs = (data ?? []) as unknown as Run[];
  const last = runs[0];
  const stale = isStale(last?.created_at);
  return (
    <>
      <PageHeader title="Scheduled job and delivery" intro="The daily job queues overdue, fault, task and warranty alerts, activates scheduled price changes and tidies old records. Each step runs on its own, so one failure never stops the rest." />
      <Card title="Delivery channels"><ul className="mt-2 space-y-2">{channelStatus().map((c) => (
        <li key={c.channel}><Badge tone={c.enabled ? "success" : "neutral"}>{c.enabled ? "On" : "Off"}</Badge> <span className="font-medium">{c.label}</span><span className="block text-sm text-slate-700">{c.note}</span></li>))}</ul></Card>
      {stale && <Alert tone="warning" className="mt-4">{last ? "The daily job has not reported for more than 36 hours." : "The daily job has not reported yet (it is set to run once a day, and records itself after each run)."}</Alert>}
      <h2 className="mt-8 text-lg font-semibold">Recent runs</h2>
      {runs.length === 0 ? <EmptyState title="No runs recorded" /> : (
        <ul className="mt-3 space-y-3">{runs.map((r) => (
          <li key={r.id}><Card as="div">
            <p className="font-semibold">{platformWhen(r.created_at)} <Badge tone={r.ok ? "success" : "danger"}>{r.ok ? "All steps worked" : "Some steps failed"}</Badge></p>
            {!r.ok && <ul className="mt-1 text-sm text-red-800">{r.detail.filter((d) => !d.ok).map((d) => <li key={d.name}>{d.name.replace(/_/g, " ")}: {d.error}</li>)}</ul>}
            <p className="mt-1 text-sm text-slate-600">{r.detail.length} steps, {r.detail.reduce((a, d) => a + d.ms, 0)} ms in total.</p>
          </Card></li>))}</ul>
      )}
    </>
  );
}
