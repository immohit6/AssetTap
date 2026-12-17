import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { evaluate, worst, type HealthSnapshot } from "@/lib/health";
import { platformWhen, requirePlatform } from "@/lib/platform";

export const metadata: Metadata = { title: "System health", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
const TONE = { ok: "success", warning: "warning", critical: "danger", not_configured: "neutral" } as const;
const LABEL = { ok: "OK", warning: "Needs a look", critical: "Act now", not_configured: "Not configured" } as const;

/** One page answering "is AssetTap healthy?". Reads only. Things the app cannot see are shown as "Not configured" instead of guessed. */
export default async function HealthPage() {
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_health");
  if (error || !data) return <Alert tone="danger">Could not read system health. Please try again.</Alert>;
  const h = data as unknown as HealthSnapshot & { recent_changes: { key: string; enabled: boolean; reason: string; at: string }[] };
  const checks = evaluate(h);
  const overall = worst(checks);
  return (
    <>
      <PageHeader title="System health" intro="What the app can see about itself. Anything it cannot see is marked Not configured, so you know it is not being watched." />
      <Alert tone={overall === "ok" ? "success" : overall === "warning" ? "warning" : "danger"}>
        {overall === "ok" ? "Everything we can measure is healthy." : overall === "warning" ? "Something needs a look. See the amber items." : "Something needs action now."} Not configured items are not monitored.
      </Alert>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {checks.map((c) => (
          <li key={c.id}><Card as="div">
            <p className="font-semibold">{c.label} <Badge tone={TONE[c.level]}>{LABEL[c.level]}</Badge></p>
            <p className="mt-1 text-sm text-slate-800">{c.detail}</p>
            <p className="mt-1 text-xs text-slate-600">{c.threshold}</p>
          </Card></li>))}
      </ul>
      <h2 className="mt-8 text-lg font-semibold">Recent emergency changes</h2>
      {h.recent_changes.length === 0 ? <p className="mt-2 text-sm text-slate-600">None.</p> : (
        <ul className="mt-2 space-y-1 text-sm">{h.recent_changes.map((r, i) => <li key={i}>{platformWhen(r.at)}: {r.key.replace(/_/g, " ")} {r.enabled ? "switched on" : "switched off"}. {r.reason}</li>)}</ul>)}
      <p className="mt-6 text-sm"><Link href="/platform/emergency" className="underline">Emergency controls</Link> · <Link href="/platform/jobs" className="underline">Daily job</Link> · <Link href="/platform/audit" className="underline">Audit history</Link></p>
    </>
  );
}
