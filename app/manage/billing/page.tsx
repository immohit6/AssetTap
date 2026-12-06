import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { STATUS_WORDS, usagePercent, type BillingSummary } from "@/lib/billing/summary";
import { ActivationCard } from "@/components/ActivationCard";
import { errorMessage, type ApiCode } from "@/lib/billing/api";
import { loadOwner } from "@/lib/billing/checkout";
import { loadCatalogue } from "@/lib/billing/catalogue";
import { billingMode } from "@/lib/billing/readiness";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Plan and billing" };

const ROWS: { key: keyof BillingSummary["usage"]; label: string }[] = [
  { key: "facilities", label: "Facilities" },
  { key: "assets", label: "Items of equipment" },
  { key: "staff", label: "Active staff" },
  { key: "kiosks", label: "Tablets" },
];

const PROBLEMS = new Set<string>(["unauthenticated", "forbidden", "bad_origin", "bad_request", "invalid_plan", "checkout_unavailable", "already_subscribed", "no_payment_account", "provider_error", "server_error"]);

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const { supabase, orgId, can } = await getManagerContext();
  if (!can("manage_billing")) notFound();
  const who = await loadOwner(supabase);
  const mode = billingMode();
  const catalogue = mode === "enquiry" ? null : await loadCatalogue();
  const problem = q.problem && PROBLEMS.has(q.problem) ? errorMessage(q.problem as ApiCode) : null;
  const { data } = await supabase.rpc("get_billing_summary", { p_org: orgId });
  const s = data as BillingSummary | null;
  if (!s) return <Alert tone="danger">Could not load billing details. Please try again.</Alert>;
  const words = STATUS_WORDS[s.status];
  const date = (v: string | null) => (v ? new Date(v).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" }) : null);
  return (
    <>
      <PageHeader title="Plan and billing" intro="Only owners can see this page. Collecting and returning equipment is never blocked by billing." />
      {problem && <Alert tone="warning" className="mb-4">{problem}</Alert>}
      {q.checkout === "cancelled" && <Alert tone="info" className="mb-4">Checkout was cancelled. Nothing was charged and your plan has not changed.</Alert>}
      {who.ok && <ActivationCard act={who.owner.status} mode={mode} catalogue={catalogue} justReturned={q.checkout === "return"} />}
      <Card title="Your plan">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xl font-semibold">{s.plan_name}</p>
          <Badge tone={words.tone}>{words.label}</Badge>
        </div>
        <p className="mt-2 text-slate-700">{words.help}</p>
        {s.current_period_end && <p className="mt-2 text-slate-700">Current period ends {date(s.current_period_end)}.</p>}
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
      <Card title="Changing your plan" className="mt-6">
        <p className="text-slate-700">{mode === "enquiry" ? "Online plan changes are not switched on yet; contact AssetTap support." : "Change or cancel your plan from the payment details page above."} Moving to a smaller plan never deletes anything: you simply cannot add more until you are under the limit.</p>
      </Card>
    </>
  );
}
