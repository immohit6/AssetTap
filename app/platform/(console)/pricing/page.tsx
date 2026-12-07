import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { centsToDollars } from "@/lib/billing/money";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { createStripePricesAction, discardPlanVersionAction, publishPlanVersionAction, savePlanVersionAction, waiveSetupFeeAction } from "./actions";

export const metadata: Metadata = { title: "Billing and pricing", robots: { index: false, follow: false } };

interface Version {
  version: number; status: "draft" | "scheduled" | "published" | "retired"; display_name: string; monthly_cents: number; annual_cents: number; setup_fee_cents: number;
  max_assets: number | null; effective_from: string | null; published_at: string | null; note: string | null; subscribers: number;
  prices: { kind: string; interval: string; livemode: boolean }[];
}
interface PlanRow { key: string; current_version: number; versions: Version[] }
const TONE = { draft: "neutral", scheduled: "info", published: "success", retired: "neutral" } as const;
const cents = (c: number) => (c / 100).toFixed(2);

/** Prices, setup fees and what is published. Platform owners only. Customers who already subscribed keep the price they signed up on. */
export default async function PricingPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const [overview, candidates] = await Promise.all([supabase.rpc("platform_pricing_overview"), supabase.rpc("platform_setup_fee_candidates")]);
  if (overview.error) return <Alert tone="danger">Could not load pricing. Please try again.</Alert>;
  const plans = ((overview.data as { plans?: PlanRow[] } | null)?.plans ?? []);
  const waivable = (candidates.data ?? []) as { org_id: string; org_name: string; plan_key: string }[];
  return (
    <>
      <PageHeader title="Billing and pricing" intro="Prices are AUD and exclude GST (shown to customers as + GST). A new version never changes what an existing customer pays: they stay on the version they signed up on. Every change needs a fresh authenticator code and is logged. Stripe prices are created in test mode only." />
      <Notice ok={sp.ok} error={sp.error} />
      <div className="grid gap-4">
        {plans.map((plan) => {
          const open = plan.versions.find((v) => v.status === "draft" || v.status === "scheduled");
          const live = plan.versions.find((v) => v.status === "published");
          const hasPrices = (v: Version) => v.prices.filter((p) => !p.livemode).length >= (v.setup_fee_cents > 0 ? 3 : 2);
          return (
            <Card key={plan.key} title={`${live?.display_name ?? plan.key} (${plan.key})`}>
              <p className="text-sm text-slate-700">{live ? `Live: ${centsToDollars(live.monthly_cents)} a month + GST, ${centsToDollars(live.annual_cents)} a year, setup ${centsToDollars(live.setup_fee_cents)}, ${live.max_assets ?? "unlimited"} items. ${live.subscribers} paying customer${live.subscribers === 1 ? "" : "s"} on this version.` : "Nothing published."}</p>
              <h3 className="mt-4 font-semibold">{open ? `Version ${open.version} (${open.status})` : "Start a new version"}</h3>
              {open?.status === "scheduled" ? (
                <p className="text-sm text-slate-700">Takes effect {platformWhen(open.effective_from)}. {centsToDollars(open.monthly_cents)} a month, setup {centsToDollars(open.setup_fee_cents)}.</p>
              ) : (
                <form action={savePlanVersionAction} className="mt-2 grid max-w-2xl gap-3 sm:grid-cols-2">
                  <input type="hidden" name="plan" value={plan.key} />
                  <div><label className="label" htmlFor={`n-${plan.key}`}>Display name</label><input id={`n-${plan.key}`} name="display_name" required minLength={2} maxLength={40} defaultValue={open?.display_name ?? live?.display_name ?? ""} className="field" /></div>
                  <div><label className="label" htmlFor={`l-${plan.key}`}>Active items per facility (blank = unlimited)</label><input id={`l-${plan.key}`} name="max_assets" inputMode="numeric" pattern="\d{0,6}" defaultValue={open ? open.max_assets ?? "" : live?.max_assets ?? ""} className="field" /></div>
                  <div><label className="label" htmlFor={`m-${plan.key}`}>Monthly price, $ ex GST</label><input id={`m-${plan.key}`} name="monthly" required inputMode="decimal" defaultValue={cents((open ?? live)?.monthly_cents ?? 0)} className="field" /></div>
                  <div><label className="label" htmlFor={`a-${plan.key}`}>Yearly price, $ ex GST</label><input id={`a-${plan.key}`} name="annual" required inputMode="decimal" defaultValue={cents((open ?? live)?.annual_cents ?? 0)} className="field" /></div>
                  <div><label className="label" htmlFor={`s-${plan.key}`}>One-time setup fee, $ ex GST</label><input id={`s-${plan.key}`} name="setup" required inputMode="decimal" defaultValue={cents((open ?? live)?.setup_fee_cents ?? 0)} className="field" /></div>
                  <div><label className="label" htmlFor={`t-${plan.key}`}>Note (optional)</label><input id={`t-${plan.key}`} name="note" maxLength={300} defaultValue={open?.note ?? ""} className="field" /></div>
                  <div className="sm:col-span-2"><SubmitButton pendingText="Saving…" className="btn btn-secondary">Save draft</SubmitButton></div>
                </form>
              )}
              {open && (
                <div className="mt-4 grid gap-3 border-t border-slate-200 pt-3">
                  {open.status === "draft" && (
                    <form action={createStripePricesAction} className="flex flex-wrap items-center gap-3">
                      <input type="hidden" name="plan" value={plan.key} /><input type="hidden" name="version" value={open.version} />
                      <SubmitButton pendingText="Creating in Stripe…" className="btn btn-secondary">Create Stripe test prices</SubmitButton>
                      {hasPrices(open) ? <Badge tone="success">Test prices ready</Badge> : <Badge tone="warning">No Stripe prices yet</Badge>}
                    </form>
                  )}
                  {open.status === "draft" && (
                    <form action={publishPlanVersionAction} className="grid max-w-2xl gap-3 sm:grid-cols-2">
                      <input type="hidden" name="plan" value={plan.key} /><input type="hidden" name="version" value={open.version} />
                      <div><label className="label" htmlFor={`w-${plan.key}`}>Start date (blank = now)</label><input id={`w-${plan.key}`} name="when" type="date" className="field" /></div>
                      <div><label className="label" htmlFor={`r-${plan.key}`}>Reason</label><input id={`r-${plan.key}`} name="reason" required minLength={5} maxLength={300} className="field" /></div>
                      <div className="sm:col-span-2"><SubmitButton pendingText="Publishing…">Publish or schedule version {open.version}</SubmitButton></div>
                    </form>
                  )}
                  <form action={discardPlanVersionAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="plan" value={plan.key} /><input type="hidden" name="version" value={open.version} />
                    <label className="sr-only" htmlFor={`d-${plan.key}`}>Reason for discarding version {open.version}</label>
                    <input id={`d-${plan.key}`} name="reason" required minLength={5} maxLength={300} placeholder="Reason for discarding" className="field w-64" />
                    <SubmitButton pendingText="Discarding…" className="btn btn-secondary">Discard version {open.version}</SubmitButton>
                  </form>
                </div>
              )}
              <details className="mt-4"><summary className="cursor-pointer text-sm font-medium">Version history</summary>
                <ul className="mt-2 divide-y divide-slate-200 text-sm">
                  {plan.versions.map((v) => (
                    <li key={v.version} className="py-2">v{v.version} <Badge tone={TONE[v.status]}>{v.status}</Badge> {v.display_name}: {centsToDollars(v.monthly_cents)} a month, {centsToDollars(v.annual_cents)} a year, setup {centsToDollars(v.setup_fee_cents)}, {v.max_assets ?? "unlimited"} items · {v.subscribers} paying · {v.published_at ? `published ${platformWhen(v.published_at)}` : "never published"}{v.note ? ` · ${v.note}` : ""}</li>
                  ))}
                </ul>
              </details>
            </Card>
          );
        })}
        <Card title="Waive a setup fee">
          {waivable.length === 0 ? <p className="text-sm text-slate-700">No customer is waiting to pay a setup fee.</p> : (
            <form action={waiveSetupFeeAction} className="grid max-w-xl gap-3">
              <div><label className="label" htmlFor="waive-org">Customer</label>
                <select id="waive-org" name="org" required className="field" defaultValue="">
                  <option value="" disabled>Choose a customer</option>
                  {waivable.map((c) => <option key={c.org_id} value={c.org_id}>{c.org_name} ({c.plan_key})</option>)}
                </select></div>
              <div><label className="label" htmlFor="waive-reason">Reason</label><input id="waive-reason" name="reason" required minLength={5} maxLength={300} className="field" /></div>
              <SubmitButton pendingText="Saving…">Waive the setup fee</SubmitButton>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}
