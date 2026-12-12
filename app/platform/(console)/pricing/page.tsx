import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { centsToDollars } from "@/lib/billing/money";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { PlanEditForm } from "../PlanEditForm";
import { createPromotionAction, createStripePricesAction, disablePromotionAction, discardPlanVersionAction, publishPlanVersionAction, migratePlanVersionAction, savePlanVersionAction, sendPromotionToStripeAction, waiveSetupFeeAction } from "./actions";

export const metadata: Metadata = { title: "Billing and pricing", robots: { index: false, follow: false } };

interface Version {
  version: number; status: "draft" | "scheduled" | "published" | "retired"; display_name: string; monthly_cents: number; annual_cents: number; setup_fee_cents: number;
  max_assets: number | null; effective_from: string | null; published_at: string | null; note: string | null; subscribers: number;
  prices: { kind: string; interval: string; livemode: boolean }[];
}
interface Promo {
  id: string; code: string; name: string; kind: "percent" | "fixed"; percent_off: number | null; amount_off_cents: number | null; applies_to: string; duration: string;
  duration_months: number | null; max_redemptions: number | null; expires_at: string | null; plan_keys: string[] | null; status: "pending" | "active" | "disabled";
  private_for: string | null; redemptions: number;
}
interface PlanRow { key: string; current_version: number; versions: Version[] }
const TONE = { draft: "neutral", scheduled: "info", published: "success", retired: "neutral" } as const;
const cents = (c: number) => (c / 100).toFixed(2);
const money = centsToDollars;
const items = (limit: number | null) => limit === null ? "Unlimited" : limit.toLocaleString("en-AU");
const statusLabel = { draft: "Saved draft", scheduled: "Scheduled", published: "Published", retired: "Retired" } as const;

function stripePriceStatus(version: Version) {
  const test = version.prices.filter((price) => !price.livemode);
  const recurring = (interval: string) => test.some((price) => price.kind === "recurring" && price.interval === interval);
  return recurring("monthly") && recurring("annual") && (version.setup_fee_cents === 0 || test.some((price) => price.kind === "setup" && price.interval === "once"));
}

function VersionReview({ published, proposed }: { published?: Version; proposed: Version }) {
  const labels = [
    ["Plan name", published?.display_name, proposed.display_name],
    ["Monthly price", published && money(published.monthly_cents), money(proposed.monthly_cents)],
    ["Annual price", published && money(published.annual_cents), money(proposed.annual_cents)],
    ["One-time setup fee", published && money(published.setup_fee_cents), money(proposed.setup_fee_cents)],
    ["Items per facility", published && items(published.max_assets), items(proposed.max_assets)],
  ];
  return (
    <div className="my-3 overflow-hidden rounded-xl border border-slate-200">
      <table className="w-full table-fixed text-left text-sm">
        <caption className="bg-slate-50 px-3 py-2 text-left font-semibold text-slate-900">Changes from the published version</caption>
        <thead className="bg-slate-50"><tr>
          <th scope="col" className="px-2 py-2 sm:px-3">Detail</th>
          <th scope="col" className="px-2 py-2 sm:px-3">{published ? `Published v${published.version}` : "Published"}</th>
          <th scope="col" className="px-2 py-2 sm:px-3">{statusLabel[proposed.status]} v{proposed.version}</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-200">
          {labels.map(([label, before, after]) => <tr key={label}>
            <th scope="row" className="px-2 py-2 font-medium text-slate-800 sm:px-3">{label}</th>
            <td className="px-2 py-2 text-slate-700 sm:px-3">{before ?? "—"}</td>
            <td className={`px-2 py-2 sm:px-3 ${before !== after ? "bg-brand-50 font-semibold text-brand-900" : ""}`}>{after}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  );
}

function PublishedPricing({ plans }: { plans: PlanRow[] }) {
  if (plans.length === 0) return <EmptyState title="No published plan versions to compare" />;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="list">
      {plans.map((plan) => {
        const published = plan.versions.find((version) => version.status === "published");
        const open = plan.versions.find((version) => version.status === "draft" || version.status === "scheduled");
        return (
          <li key={plan.key} className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-lg font-bold text-slate-900">{published?.display_name ?? open?.display_name ?? plan.key}</h3>
            <p className="flex flex-wrap gap-1.5">
              {published ? <Badge tone="success">Published v{published.version}</Badge> : <Badge>No published version</Badge>}
              {open && <Badge tone={TONE[open.status]}>{statusLabel[open.status]} v{open.version}</Badge>}
            </p>
            {published && <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums">
              <div><dt className="text-slate-700">Monthly</dt><dd className="font-semibold">{money(published.monthly_cents)}</dd></div>
              <div><dt className="text-slate-700">Annual</dt><dd className="font-semibold">{money(published.annual_cents)}</dd></div>
              <div><dt className="text-slate-700">One-time setup fee</dt><dd className="font-semibold">{money(published.setup_fee_cents)}</dd></div>
              <div><dt className="text-slate-700">Items per facility</dt><dd className="font-semibold">{items(published.max_assets)}</dd></div>
            </dl>}
            <Link href={`#version-${plan.key}`} className="mt-auto inline-flex min-h-11 items-center text-sm font-semibold text-brand-900 underline underline-offset-4">
              Manage versions<span className="sr-only"> of {published?.display_name ?? open?.display_name ?? plan.key}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}


/** Prices, setup fees and what is published. Platform owners only. Customers who already subscribed keep the price they signed up on. */
export default async function PricingPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const [overview, candidates, promoRes, orgRes, migRes] = await Promise.all([
    supabase.rpc("platform_pricing_overview"), supabase.rpc("platform_setup_fee_candidates"), supabase.rpc("platform_promotions_list"), supabase.rpc("platform_org_choices"),
    supabase.rpc("platform_version_migration_list"),
  ]);
  if (overview.error) return <Alert tone="danger">Could not load pricing. Please try again.</Alert>;
  const plans = ((overview.data as { plans?: PlanRow[] } | null)?.plans ?? []);
  const promos = ((promoRes.data ?? []) as Promo[]);
  const orgs = (orgRes.data ?? []) as { id: string; name: string }[];
  const movable = (migRes.data ?? []) as { org_id: string; org_name: string; plan_key: string; interval: string; from_version: number; to_version: number; from_cents: number; to_cents: number }[];
  const waivable =(candidates.data ?? []) as { org_id: string; org_name: string; plan_key: string }[];
  return (
    <>
      <PageHeader
        title="Pricing versions and promotions"
        intro="Review the prices customers see, prepare the next version and manage discounts. All amounts are in AUD, excluding GST."
        actions={<LinkButton href="/pricing">View public pricing</LinkButton>}
      />
      <Notice ok={sp.ok} error={sp.error} />
      <nav aria-label="Pricing management sections" className="mb-6 flex flex-wrap gap-2">
        <LinkButton href="/platform/plans">Compare plans and features</LinkButton>
        <LinkButton href="#promotion-management">Promotions</LinkButton>
        <LinkButton href="#customer-pricing">Customer pricing</LinkButton>
      </nav>
      <section aria-labelledby="published-pricing" className="mb-6">
        <h2 id="published-pricing" className="mb-2 text-xl font-bold text-slate-900">Published pricing</h2>
        <p className="mb-4 text-sm text-slate-700">Existing subscribers keep their version. A saved draft becomes public after it is published or its scheduled start takes effect.</p>
        <PublishedPricing plans={plans} />
      </section>
      <div className="grid gap-4">
        {plans.map((plan) => {
          const open = plan.versions.find((v) => v.status === "draft" || v.status === "scheduled");
          const live = plan.versions.find((v) => v.status === "published");
          const name = live?.display_name ?? open?.display_name ?? plan.key;
          return (
            <section key={plan.key} id={`version-${plan.key}`} aria-labelledby={`heading-${plan.key}`} className="card scroll-mt-5">
              <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 id={`heading-${plan.key}`} className="text-lg font-bold text-slate-900">{name} pricing versions</h2>
                {open && <Badge tone={TONE[open.status]}>{statusLabel[open.status]} v{open.version}</Badge>}
              </header>
              <p className="text-sm text-slate-700">{live ? `${live.subscribers} ${live.subscribers === 1 ? "subscriber uses" : "subscribers use"} published version ${live.version}. Existing subscription prices are kept on publication.` : "No version of this plan is published."}</p>
              {open?.status === "scheduled" ? (
                <>
                  <p className="mt-3 text-sm font-semibold text-slate-900">Scheduled to take effect {platformWhen(open.effective_from)}.</p>
                  <VersionReview published={live} proposed={open} />
                </>
              ) : (
                <details className="mt-3" open={open?.status === "draft" ? true : undefined}>
                  <summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-900">{open ? "Edit draft pricing" : "Start a new version"}</summary>
                <PlanEditForm action={savePlanVersionAction} className="mt-2 grid max-w-2xl gap-3 sm:grid-cols-2">
                  <input type="hidden" name="plan" value={plan.key} />
                  <div><label className="label" htmlFor={`n-${plan.key}`}>Display name</label><input id={`n-${plan.key}`} name="display_name" required minLength={2} maxLength={40} defaultValue={open?.display_name ?? live?.display_name ?? ""} className="field" /></div>
                  <div><label className="label" htmlFor={`l-${plan.key}`}>Active items per facility (blank = unlimited)</label><input id={`l-${plan.key}`} name="max_assets" inputMode="numeric" pattern="\d{0,6}" defaultValue={open ? open.max_assets ?? "" : live?.max_assets ?? ""} className="field" /></div>
                  <div><label className="label" htmlFor={`m-${plan.key}`}>Monthly price, $ ex GST</label><input id={`m-${plan.key}`} name="monthly" required inputMode="decimal" defaultValue={cents((open ?? live)?.monthly_cents ?? 0)} className="field" /></div>
                  <div><label className="label" htmlFor={`a-${plan.key}`}>Yearly price, $ ex GST</label><input id={`a-${plan.key}`} name="annual" required inputMode="decimal" defaultValue={cents((open ?? live)?.annual_cents ?? 0)} className="field" /></div>
                  <div><label className="label" htmlFor={`s-${plan.key}`}>One-time setup fee, $ ex GST</label><input id={`s-${plan.key}`} name="setup" required inputMode="decimal" defaultValue={cents((open ?? live)?.setup_fee_cents ?? 0)} className="field" /></div>
                  <div><label className="label" htmlFor={`t-${plan.key}`}>Note (optional)</label><input id={`t-${plan.key}`} name="note" maxLength={300} defaultValue={open?.note ?? ""} className="field" /></div>
                  <div className="sm:col-span-2"><SubmitButton pendingText="Saving…" className="btn btn-secondary">Save draft</SubmitButton></div>
                </PlanEditForm>
                </details>
              )}
              {open && (
                <div className="mt-4 grid gap-3 border-t border-slate-200 pt-3">
                  {open.status === "draft" && (
                    <form action={createStripePricesAction} className="flex flex-wrap items-center gap-3">
                      <input type="hidden" name="plan" value={plan.key} /><input type="hidden" name="version" value={open.version} />
                      <SubmitButton pendingText="Creating in Stripe…" className="btn btn-secondary">Create Stripe test prices</SubmitButton>
                      {stripePriceStatus(open) ? <Badge tone="success">Stripe test prices recorded</Badge> : <Badge tone="warning">Stripe test prices incomplete</Badge>}
                    </form>
                  )}
                  {open.status === "draft" && (
                    <details>
                      <summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-900">Review the saved draft and publish</summary>
                      <VersionReview published={live} proposed={open} />
                      <p className="mb-3 text-sm text-slate-700">Review the saved values above. Save any edits before publishing. Existing subscribers keep their current price, and item-limit changes may be blocked while they use an older version.</p>
                      <form action={publishPlanVersionAction} className="grid max-w-2xl gap-3 sm:grid-cols-2">
                        <input type="hidden" name="plan" value={plan.key} /><input type="hidden" name="version" value={open.version} />
                        <div><label className="label" htmlFor={`w-${plan.key}`}>Schedule start (leave blank to publish now)</label><input id={`w-${plan.key}`} name="when" type="date" className="field" /></div>
                        <div><label className="label" htmlFor={`r-${plan.key}`}>Reason</label><input id={`r-${plan.key}`} name="reason" required minLength={5} maxLength={300} className="field" /></div>
                        <div className="sm:col-span-2"><SubmitButton pendingText="Submitting…">Publish or schedule version {open.version}</SubmitButton></div>
                      </form>
                    </details>
                  )}
                  <form action={discardPlanVersionAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="plan" value={plan.key} /><input type="hidden" name="version" value={open.version} />
                    <label className="sr-only" htmlFor={`d-${plan.key}`}>Reason for discarding version {open.version}</label>
                    <input id={`d-${plan.key}`} name="reason" required minLength={5} maxLength={300} placeholder="Reason for discarding" className="field w-64" />
                    <SubmitButton pendingText="Discarding…" className="btn btn-secondary">Discard version {open.version}</SubmitButton>
                  </form>
                </div>
              )}
              <details className="mt-4"><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-slate-900">Version history</summary>
                <ul className="mt-2 divide-y divide-slate-200 text-sm">
                  {plan.versions.map((v) => (
                    <li key={v.version} className="py-2">v{v.version} <Badge tone={TONE[v.status]}>{statusLabel[v.status]}</Badge> {v.display_name} · {money(v.monthly_cents)} monthly · {money(v.annual_cents)} annually · {money(v.setup_fee_cents)} setup · {items(v.max_assets)} items per facility · {v.subscribers} subscribers · {v.published_at ? `Published ${platformWhen(v.published_at)}` : "Never published"}{v.note ? ` · ${v.note}` : ""}</li>
                  ))}
                </ul>
              </details>
            </section>
          );
        })}
        <section id="promotion-management" aria-labelledby="promotion-heading" className="card scroll-mt-5">
          <h2 id="promotion-heading" className="mb-2 text-lg font-bold text-slate-900">Promotions and codes</h2>
          <p className="text-sm text-slate-700">Discounts customers can use when they pay. A code is checked here first, then applied by Stripe (test mode). Rules cannot be edited after creation: disable it and make a new one.</p>
          {promoRes.error ? <Alert tone="warning" className="mt-3">Promotions are unavailable. Refresh the page to try again.</Alert> : promos.length === 0 ? <p className="mt-3 text-sm">No promotions yet.</p> : (
            <ul className="mt-3 divide-y divide-slate-200 text-sm">
              {promos.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <span className="font-mono font-semibold">{m.code}</span>
                  <Badge tone={m.status === "active" ? "success" : m.status === "pending" ? "warning" : "neutral"}>{m.status === "pending" ? "Not in Stripe yet" : m.status}</Badge>
                  <span>{m.kind === "percent" ? `${m.percent_off}% off` : `${centsToDollars(m.amount_off_cents ?? 0)} off`} {m.applies_to === "both" ? "plan and setup fee" : m.applies_to === "setup" ? "setup fee" : "plan price"}, {m.duration === "repeating" ? `${m.duration_months} months` : m.duration}</span>
                  <span className="text-slate-600">{m.redemptions}{m.max_redemptions ? ` of ${m.max_redemptions}` : ""} used{m.expires_at ? ` · ends ${platformWhen(m.expires_at)}` : ""}{m.plan_keys ? ` · ${m.plan_keys.join(", ")} only` : ""}{m.private_for ? ` · private for ${m.private_for}` : ""}</span>
                  {m.status === "pending" && <form action={sendPromotionToStripeAction}><input type="hidden" name="id" value={m.id} /><SubmitButton pendingText="Sending…" className="btn btn-secondary">Send to Stripe</SubmitButton></form>}
                  {m.status !== "disabled" && (
                    <form action={disablePromotionAction} className="ml-auto flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={m.id} />
                      <label className="sr-only" htmlFor={`dp-${m.id}`}>Reason for disabling {m.code}</label>
                      <input id={`dp-${m.id}`} name="reason" required minLength={5} maxLength={300} placeholder="Reason" className="field w-48" />
                      <SubmitButton pendingText="Disabling…" className="btn btn-secondary">Disable</SubmitButton>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          <details className="mt-4">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-900">Create a promotion</summary>
          <form action={createPromotionAction} className="mt-2 grid max-w-2xl gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="pc-code">Code</label><input id="pc-code" name="code" required minLength={3} maxLength={30} className="field" /></div>
            <div><label className="label" htmlFor="pc-name">Name</label><input id="pc-name" name="name" required minLength={3} maxLength={80} className="field" /></div>
            <div><label className="label" htmlFor="pc-kind">Type</label><select id="pc-kind" name="kind" className="field" defaultValue="percent"><option value="percent">Percentage off</option><option value="fixed">Fixed amount off</option></select></div>
            <div><label className="label" htmlFor="pc-amount">Amount (percent, or dollars ex GST)</label><input id="pc-amount" name="amount" required inputMode="decimal" className="field" /></div>
            <div><label className="label" htmlFor="pc-applies">Applies to</label><select id="pc-applies" name="applies_to" className="field" defaultValue="recurring"><option value="recurring">Plan price</option><option value="setup">Setup fee only</option><option value="both">Plan price and setup fee</option></select></div>
            <div><label className="label" htmlFor="pc-duration">Lasts</label><select id="pc-duration" name="duration" className="field" defaultValue="once"><option value="once">Once (first payment)</option><option value="repeating">A number of months</option><option value="forever">Forever</option></select></div>
            <div><label className="label" htmlFor="pc-months">Months (if a number of months)</label><input id="pc-months" name="months" inputMode="numeric" className="field" /></div>
            <div><label className="label" htmlFor="pc-max">Total uses allowed (blank = no limit)</label><input id="pc-max" name="max" inputMode="numeric" className="field" /></div>
            <div><label className="label" htmlFor="pc-expires">Last day it can be used (blank = none)</label><input id="pc-expires" name="expires" type="date" className="field" /></div>
            <fieldset className="sm:col-span-1"><legend className="label">Only these plans (none ticked = all)</legend>
              {["starter", "professional", "business"].map((key) => {
                const name = plans.find((plan) => plan.key === key)?.versions.find((version) => version.status === "published")?.display_name ?? key;
                return <label key={key} className="mr-3 inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="plans" value={key} />{name}</label>;
              })}</fieldset>
            <div className="sm:col-span-2"><label className="label" htmlFor="pc-org">Private offer for one customer (optional)</label>
              <select id="pc-org" name="org" className="field" defaultValue=""><option value="">Everyone</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
              {orgRes.error && <p className="mt-1 text-sm text-slate-700">Customer choices are unavailable. Refresh before creating a private promotion.</p>}</div>
            <div className="sm:col-span-2"><label className="label" htmlFor="pc-reason">Reason</label><input id="pc-reason" name="reason" required minLength={5} maxLength={300} className="field" /></div>
            <div className="sm:col-span-2"><SubmitButton pendingText="Creating…">Create promotion</SubmitButton></div>
          </form>
          </details>
        </section>
        <section id="customer-pricing" aria-labelledby="customer-pricing-heading" className="grid scroll-mt-5 gap-4">
          <h2 id="customer-pricing-heading" className="text-xl font-bold text-slate-900">Customer pricing</h2>
        <Card title="Move a customer to the newest price">
          {migRes.error ? <Alert tone="warning">Could not load customers eligible for a price change.</Alert> : movable.length === 0 ? <p className="text-sm text-slate-700">No customers are eligible to move to a newer price.</p> : (
            <form action={migratePlanVersionAction} className="grid max-w-xl gap-3">
              <p className="text-sm text-slate-700">This changes what the customer pays. Stripe charges or credits the difference for the rest of the current period. Tell the customer first.</p>
              <div><label className="label" htmlFor="mig-org">Customer</label>
                <select id="mig-org" name="org" required className="field" defaultValue="">
                  <option value="" disabled>Choose a customer</option>
                  {movable.map((c) => <option key={c.org_id} value={c.org_id}>{c.org_name}: {c.plan_key} {c.interval}, {money(c.from_cents)} to {money(c.to_cents)} (+ GST)</option>)}
                </select></div>
              <div><label className="label" htmlFor="mig-reason">Reason</label><input id="mig-reason" name="reason" required minLength={5} maxLength={300} className="field" /></div>
              <SubmitButton pendingText="Moving…">Move to the newest price</SubmitButton>
            </form>
          )}
        </Card>
        <Card title="Waive a setup fee">
          {candidates.error ? <Alert tone="warning">Could not load customers waiting to pay a setup fee.</Alert> : waivable.length === 0 ? <p className="text-sm text-slate-700">No customer is waiting to pay a setup fee.</p> : (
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
        </section>
      </div>
    </>
  );
}
