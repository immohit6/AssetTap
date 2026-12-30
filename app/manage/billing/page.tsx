import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { STATUS_WORDS, usagePercent, type BillingSummary } from "@/lib/billing/summary";
import { ActivationCard } from "@/components/ActivationCard";
import { errorMessage, isApiCode } from "@/lib/billing/api";
import { loadOwner } from "@/lib/billing/checkout";
import { loadCatalogue } from "@/lib/billing/catalogue";
import { currentBillingMode } from "@/lib/billing/pricing";
import { currentUpgradeOptions, listUpgradeRequests } from "@/lib/billing/upgrade";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Plan and billing" };

const ROWS: { key: keyof BillingSummary["usage"]; label: string }[] = [
  { key: "facilities", label: "Facilities" },
  { key: "assets", label: "Items of equipment" },
  { key: "staff", label: "Active staff" },
  { key: "kiosks", label: "Tablets" },
];

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const { supabase, orgId, can, facility } = await getManagerContext();
  if (!can("manage_billing")) notFound();
  const who = await loadOwner(supabase);
  const mode = await currentBillingMode();
  const catalogue = mode === "enquiry" ? null : await loadCatalogue();
  const problem = isApiCode(q.problem) ? errorMessage(q.problem) : null;
  const [{ data }, historyRes, upgrade, requests] = await Promise.all([
    supabase.rpc("get_billing_summary", { p_org: orgId }),
    supabase.rpc("org_plan_changes", { p_org: orgId }),
    currentUpgradeOptions(),
    listUpgradeRequests(supabase, orgId),
  ]);
  const history = (historyRes.data ?? []) as { id: string; old_plan: string; new_plan: string; new_interval: string | null; direction: string; effective_at: string; source: string; reason: string | null; paused: number; reactivated: number }[];
  const s = data as BillingSummary | null;
  if (!s) return <Alert tone="danger">Could not load billing details. Please try again.</Alert>;
  const words = STATUS_WORDS[s.status];
  const upgradeFeatureNames = new Map(upgrade?.locked_features.map((feature) => [feature.key, feature.name]));
  const nextFeatures = upgrade?.next_plan && !upgrade.restricted
    ? upgrade.locked_features.filter((feature) => feature.unlocked_by.plan === upgrade.next_plan?.plan) : [];
  const date = (v: string | null) => (v ? new Date(v).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" }) : null);
  return (
    <>
      <PageHeader title="Plan and billing" intro="Only owners can see this page. A late payment never stops collecting or returning equipment. If the subscription ends, collecting stops and returns keep working for 7 days." />
      {problem && <Alert tone="warning" className="mb-4">{problem}</Alert>}
      {q.changed === "pending" && <Alert tone="info" className="mb-4">Your plan change was received and the payment went through. We are waiting for the final confirmation, which can take a minute. Refresh this page shortly. Nothing more is needed from you.</Alert>}
      {q.changed === "1" && <Alert tone="success" className="mb-4">Your plan has been changed. Your allowance applies straight away.</Alert>}
      {q.checkout === "cancelled" && <Alert tone="info" className="mb-4">Checkout was cancelled. Nothing was charged and your plan has not changed.</Alert>}
      {who.ok && <ActivationCard act={who.owner.status} mode={mode} catalogue={catalogue} justReturned={q.checkout === "return"} />}
      <Card title="Your plan">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xl font-semibold">{s.plan_name}</p>
          <Badge tone={words.tone}>{words.label}</Badge>
        </div>
        <p className="mt-2 text-slate-700">{words.help}</p>
        {s.cancel_at
          ? <Alert tone="warning" className="mt-3">Your subscription is set to end on {date(s.cancel_at)}. Everything keeps working until then. After that, staff can no longer collect equipment and returns stop 7 days later. To keep it, open the billing portal and renew.</Alert>
          : s.current_period_end && <p className="mt-2 text-slate-700">Current period ends {date(s.current_period_end)}.</p>}
        {s.blocked_reason && <Alert tone="warning" className="mt-3">{s.blocked_reason}</Alert>}
      </Card>
      <Card title="What you are using" className="mt-6">
        <ul className="space-y-4">
          {ROWS.map(({ key, label }) => {
            const used = s.usage[key];
            const limit = s.limits[key];
            const pct = usagePercent(used, limit);
            return (
              <li key={key}>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-medium">{label}</span>
                  <span className="text-slate-700">{used} of {limit === null ? "unlimited" : limit}</span>
                </div>
                {pct !== null && (
                  <div className="mt-1 h-2 overflow-hidden rounded bg-slate-200" role="img" aria-label={`${label}: ${pct} percent of your plan used`}>
                    <div className={`h-full ${pct >= 100 ? "bg-red-700" : pct >= 80 ? "bg-amber-600" : "bg-brand-600"}`} style={{ width: `${pct}%` }} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
      {!upgrade?.restricted && <Card title="Changing your plan" className="mt-6">
        <p className="text-slate-700">{mode === "enquiry" ? "Online plan changes are not switched on yet; contact Asset Tap support. You can still compare plans." : "Compare plans and see exactly what changes before you confirm. Payment details and cancelling are in the billing portal."}</p>
        <p className="mt-2 text-slate-700">Moving to a smaller plan never deletes anything. Items above the new allowance are paused (you choose which stay active); paused items can still be returned, and an upgrade switches them back on with the same labels.</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <Link className="btn btn-primary" href="/manage/billing/change">Compare and change plan</Link>
          <Link className="btn btn-secondary" href="/manage/plan-items">Active and paused items</Link>
        </div>
      </Card>}
      <Card title="Plan change history" className="mt-6">
        {history.length === 0 ? <p className="text-slate-700">No plan changes yet.</p> : (
          <ul className="divide-y divide-slate-200">
            {history.map((h) => (
              <li key={h.id} className="py-2">
                <p className="font-medium">{h.old_plan} to {h.new_plan}{h.new_interval ? ` (${h.new_interval})` : ""} <Badge tone={h.direction === "downgrade" ? "warning" : "success"}>{h.direction}</Badge></p>
                <p className="text-sm text-slate-700">{date(h.effective_at)}{h.source === "provider" ? ", changed in the billing portal" : h.source === "operator" ? ", changed by Asset Tap" : ""}{h.paused ? `, ${h.paused} paused` : ""}{h.reactivated ? `, ${h.reactivated} switched back on` : ""}{h.reason ? `. Reason: ${h.reason}` : ""}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {nextFeatures.length > 0 && (
        <Card title={`What you would get on ${upgrade?.next_plan?.name}`} className="mt-6">
          <ul className="grid gap-3 sm:grid-cols-2">
            {nextFeatures.map((feature) => <li key={feature.key}><strong>{feature.name}</strong><p className="text-sm text-slate-700">{feature.description}</p></li>)}
          </ul>
        </Card>
      )}
      <Card title="Requests from your team" className="mt-6">
        {requests.length === 0 ? <p className="text-slate-700">No requests.</p> : (
          <ul className="divide-y divide-slate-200">
            {requests.map((request) => (
              <li key={request.id} className="wrap-anywhere py-2">
                <p className="font-semibold">{request.kind === "limit" ? "A higher item limit" : request.feature && upgradeFeatureNames.get(request.feature) || "Extra plan access"}</p>
                <p className="text-sm text-slate-700">{request.requested_by || "Team member"} · {request.facility} · {formatInTimeZone(request.created_at, facility.timezone)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
