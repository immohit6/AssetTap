import type { Metadata } from "next";
import Link from "next/link";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { keyIsLive, stripeConfigured } from "@/lib/billing/pricing";
import { DESCRIBE, reconcile, type Finding, type LocalBilling } from "@/lib/billing/reconcile";
import { listSubscriptions, StripeError } from "@/lib/billing/stripe";
import { logServerError } from "@/lib/log";
import { platformWhen, requirePlatform } from "@/lib/platform";

export const metadata: Metadata = { title: "Billing health", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

interface Row extends LocalBilling { past_due_since: string | null; block_reason: string | null }

/** Where AssetTap's billing records stand, and (on request) a read-only comparison with Stripe. Nothing here changes anything. Owner only. */
export default async function BillingHealthPage({ searchParams }: { searchParams: Promise<{ check?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_billing_snapshot");
  if (error || !data) return <Alert tone="danger">Could not load billing records. Please try again.</Alert>;
  const snap = data as unknown as { rows: Row[]; grace_days: number };
  const rows = snap.rows;
  const overdue = rows.filter((r) => r.status === "past_due");
  const blocked = rows.filter((r) => r.block_reason);
  const hasStripe = stripeConfigured();

  let findings: Finding[] | null = null; let checkError = "";
  if (sp.check === "1") {
    if (!hasStripe) checkError = "Stripe is not connected on this site, so there is nothing to compare with.";
    else {
      try { findings = reconcile(rows, await listSubscriptions()); }
      catch (e) { logServerError("billing_reconcile_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e); checkError = "Could not read Stripe just now. Please try again."; }
    }
  }
  const name = (id: string | null) => rows.find((r) => r.org_id === id)?.name ?? "unknown organisation";
  return (
    <>
      <PageHeader title="Billing health" intro={`What Asset Tap holds for each organisation's subscription. Mode: ${hasStripe ? (keyIsLive() ? "LIVE Stripe" : "Stripe TEST mode") : "Stripe not connected"}. A payment that is overdue for more than ${snap.grace_days} days stops new items being added; collecting and returning equipment always keeps working. This page only reads.`} />
      <div className="grid gap-3 sm:grid-cols-3">
        {[["Organisations with billing", rows.length], ["Payment overdue", overdue.length], ["New items blocked", blocked.length]].map(([k, v]) => (
          <div key={String(k)} className="rounded-lg border border-slate-200 bg-white p-3"><p className="text-sm text-slate-600">{k}</p><p className="mt-1 text-2xl font-semibold">{v}</p></div>
        ))}
      </div>

      <Card title="Compare with Stripe" className="mt-6">
        <p className="text-slate-700">Reads every subscription from Stripe and lists differences. It never changes either side: you decide what to do about each one. Normally the two stay in step automatically.</p>
        <p className="mt-3"><Link className="btn btn-primary" href="/platform/billing-health?check=1" aria-disabled={!hasStripe}>Run the comparison</Link></p>
        {checkError && <Alert tone="warning" className="mt-3">{checkError}</Alert>}
        {findings && (findings.length === 0
          ? <Alert tone="success" className="mt-3">Asset Tap and Stripe agree on every subscription.</Alert>
          : <ul className="mt-3 divide-y divide-slate-200">{findings.map((f, i) => (
              <li key={i} className="py-2"><p className="font-medium">{DESCRIBE[f.kind]}</p>
                <p className="text-sm text-slate-700">{"org_id" in f && f.org_id ? name(f.org_id) : "—"}{"ours" in f ? `: Asset Tap says ${f.ours}, Stripe says ${f.theirs}` : ""}{"subscription" in f ? ` (${f.subscription})` : ""}{"subscriptions" in f ? ` (${f.subscriptions.join(", ")})` : ""}</p></li>))}</ul>)}
      </Card>

      <h2 className="mt-8 text-lg font-semibold">Organisations</h2>
      {rows.length === 0 ? <EmptyState title="No billing records yet" /> : (
        <Card><div className="record-table-frame"><table role="table" className="record-table w-full text-left text-sm">
          <caption className="sr-only">Billing state of each organisation</caption>
          <thead role="rowgroup"><tr role="row" className="border-b border-slate-300 text-slate-700"><th role="columnheader" scope="col" className="py-2 pr-3">Organisation</th><th role="columnheader" scope="col" className="pr-3">Plan</th><th role="columnheader" scope="col" className="pr-3">Status</th><th role="columnheader" scope="col" className="pr-3">Paid until</th><th role="columnheader" scope="col">Effect</th></tr></thead>
          <tbody role="rowgroup">{rows.map((r) => (
            <tr role="row" key={r.org_id} className="border-b border-slate-200 align-top">
              <th role="rowheader" scope="row" className="py-2 pr-3 font-medium"><Link className="underline" href={`/platform/organisations/${r.org_id}`}>{r.name}</Link></th>
              <td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Plan</span>{r.plan_key}{r.interval ? ` (${r.interval})` : ""}</td>
              <td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Status</span><Badge tone={r.status === "active" ? "success" : r.status === "past_due" || r.status === "suspended" ? "danger" : "neutral"}>{r.suspended ? "suspended" : r.status}</Badge>{r.status === "past_due" && r.past_due_since ? <span className="block text-xs text-slate-600">since {platformWhen(r.past_due_since)}</span> : null}</td>
              <td role="cell" className="pr-3"><span className="record-label" aria-hidden="true">Paid until</span>{r.current_period_end ? platformWhen(r.current_period_end) : "—"}</td>
              <td role="cell" className="text-slate-700"><span className="record-label" aria-hidden="true">Effect</span>{r.block_reason ?? "Nothing blocked"}</td>
            </tr>))}</tbody></table></div></Card>
      )}
    </>
  );
}
