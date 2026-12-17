import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { centsToDollars } from "@/lib/billing/money";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { PlanEditForm } from "../PlanEditForm";
import { createPromotionAction, disablePromotionAction, discardPlanVersionAction, migratePlanVersionAction, savePlanPriceAction, sendPromotionToStripeAction, setPlanOnSaleAction, waiveSetupFeeAction } from "./actions";

export const metadata: Metadata = { title: "Prices and promotions", robots: { index: false, follow: false } };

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
interface Visibility { key: string; name: string; on_sale: boolean; has_published_price: boolean; organisations: number }
interface PlanRow { key: string; current_version: number; versions: Version[] }
const TONE = { draft: "neutral", scheduled: "info", published: "success", retired: "neutral" } as const;
const cents = (c: number) => (c / 100).toFixed(2);
const money = centsToDollars;
const items = (limit: number | null) => limit === null ? "Unlimited" : limit.toLocaleString("en-AU");
const statusLabel = { draft: "Saved draft", scheduled: "Scheduled", published: "Published", retired: "Retired" } as const;

/** The differences between what is live and a proposed version, in plain words. Empty when they are the same. */
function changesFrom(live: Version | undefined, next: Version): string[] {
  const out: string[] = [];
  const row = (label: string, before: string | undefined, after: string) => { if (before !== after) out.push(before === undefined ? `${label}: ${after}` : `${label}: ${before} → ${after}`); };
  row("Name", live?.display_name, next.display_name);
  row("Monthly price", live && money(live.monthly_cents), money(next.monthly_cents));
  row("Yearly price", live && money(live.annual_cents), money(next.annual_cents));
  row("Setup fee", live && money(live.setup_fee_cents), money(next.setup_fee_cents));
  row("Items per facility", live && items(live.max_assets), items(next.max_assets));
  return out;
}

function VersionReview({ published, proposed }: { published?: Version; proposed: Version }) {
  const changes = changesFrom(published, proposed);
  return changes.length === 0 ? <p className="my-2 text-sm text-slate-700">Nothing differs from the live version.</p> : (
    <ul className="my-2 list-disc pl-5 text-sm text-slate-900">{changes.map((c) => <li key={c}>{c}</li>)}</ul>
  );
}

/** Prices, setup fees and what is published. Platform owners only. Customers who already subscribed keep the price they signed up on. */
export default async function PricingPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const [overview, candidates, promoRes, orgRes, migRes, visRes] = await Promise.all([
    supabase.rpc("platform_pricing_overview"), supabase.rpc("platform_setup_fee_candidates"), supabase.rpc("platform_promotions_list"), supabase.rpc("platform_org_choices"),
    supabase.rpc("platform_version_migration_list"), supabase.rpc("platform_plan_visibility"),
  ]);
  if (overview.error) return <Alert tone="danger">Could not load pricing. Please try again.</Alert>;
  const plans = ((overview.data as { plans?: PlanRow[] } | null)?.plans ?? []);
  const promos = ((promoRes.data ?? []) as Promo[]);
  const orgs = (orgRes.data ?? []) as { id: string; name: string }[];
  const movable = (migRes.data ?? []) as { org_id: string; org_name: string; plan_key: string; interval: string; from_version: number; to_version: number; from_cents: number; to_cents: number }[];
  const waivable = (candidates.data ?? []) as { org_id: string; org_name: string; plan_key: string }[];
  // If the on/off list cannot be read, the switches are left out (the rest of the page still works).
  const visibility = new Map(((visRes.error ? [] : (visRes.data ?? [])) as Visibility[]).map((v) => [v.key, v]));
  const paid = plans.filter((plan) => ["starter", "professional", "business"].includes(plan.key));
  return (
    <>
      <PageHeader
        title="Prices and promotions"
        intro="Change what new customers pay and create discount codes. Amounts are in AUD, excluding GST. Customers who already subscribed keep the price they signed up on."
        actions={<LinkButton href="/pricing">View public pricing</LinkButton>}
      />
      <Notice ok={sp.ok} error={sp.error} />
      <Alert tone="info" className="mb-4">
        <strong>Publish</strong> puts a new price on the website within about 10 seconds. <strong>Save draft only</strong> keeps it private: nothing changes for customers until you publish it.
        Saving needs a fresh authenticator code; if it asks, enter it and press the button again.
      </Alert>
      <h2 className="mb-3 text-xl font-bold text-slate-900">Plan prices</h2>
      <div className="grid gap-4">
        {paid.map((plan) => {
          const open = plan.versions.find((v) => v.status === "draft" || v.status === "scheduled");
          const live = plan.versions.find((v) => v.status === "published");
          const name = live?.display_name ?? open?.display_name ?? plan.key;
          const draft = open?.status === "draft" ? open : undefined;
          const form = draft ?? live;
          const draftChanges = draft ? changesFrom(live, draft) : [];
          return (
            <section key={plan.key} id={`version-${plan.key}`} aria-labelledby={`heading-${plan.key}`} className="card scroll-mt-5">
              <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 id={`heading-${plan.key}`} className="text-lg font-bold text-slate-900">{name}</h3>
                {draft ? <Badge tone="warning">Unpublished draft</Badge> : open?.status === "scheduled" ? <Badge tone="info">Scheduled</Badge> : <Badge tone="success">Live</Badge>}
              </header>
              {visibility.get(plan.key) && (() => {
                const v = visibility.get(plan.key)!;
                return (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-sm text-slate-800">
                      <strong>On the website:</strong> {v.on_sale ? <Badge tone="success">Shown</Badge> : <Badge tone="warning">Switched off</Badge>}
                      {!v.on_sale && <span className="ml-2">Not listed, and nobody can sign up for it or switch to it.{v.organisations > 0 ? ` ${v.organisations} ${v.organisations === 1 ? "customer is" : "customers are"} on it and keep${v.organisations === 1 ? "s" : ""} it.` : ""}</span>}
                    </p>
                    <form action={setPlanOnSaleAction}>
                      <input type="hidden" name="plan" value={plan.key} />
                      <input type="hidden" name="on" value={v.on_sale ? "false" : "true"} />
                      <SubmitButton className={v.on_sale ? "btn btn-secondary" : "btn btn-primary"} pendingText="Saving…">{v.on_sale ? "Switch off" : "Switch on"}</SubmitButton>
                    </form>
                  </div>
                );
              })()}
              {live && (
                <p className="mb-3 text-sm text-slate-800">
                  <strong>Live now:</strong> {money(live.monthly_cents)} a month · {money(live.annual_cents)} a year · setup fee {live.setup_fee_cents === 0 ? "none" : money(live.setup_fee_cents)} · {items(live.max_assets)} items per facility.
                  {" "}{live.subscribers} {live.subscribers === 1 ? "customer is" : "customers are"} on it and keep{live.subscribers === 1 ? "s" : ""} that price.
                </p>
              )}
              {draft && (
                <Alert tone="warning" title="You have a saved draft that customers cannot see yet" className="mb-3">
                  <VersionReview published={live} proposed={draft} />
                  <p className="text-sm">{draftChanges.length > 0 ? "Press Publish below to put this on the website." : "It is the same as the live version, so there is nothing to publish."}</p>
                </Alert>
              )}
              {open?.status === "scheduled" ? (
                <>
                  <p className="text-sm font-semibold text-slate-900">Scheduled to take effect {platformWhen(open.effective_from)}.</p>
                  <VersionReview published={live} proposed={open} />
                  <p className="text-sm text-slate-700">To change it, throw it away below and start again.</p>
                </>
              ) : (
                <PlanEditForm action={savePlanPriceAction} className="grid max-w-2xl gap-3 sm:grid-cols-2">
                  <input type="hidden" name="plan" value={plan.key} />
                  <div><label className="label" htmlFor={`n-${plan.key}`}>Plan name</label><input id={`n-${plan.key}`} name="display_name" required minLength={2} maxLength={40} defaultValue={form?.display_name ?? name} className="field" /></div>
                  <div><label className="label" htmlFor={`m-${plan.key}`}>Monthly price, $ ex GST</label><input id={`m-${plan.key}`} name="monthly" required inputMode="decimal" defaultValue={cents(form?.monthly_cents ?? 0)} className="field" /></div>
                  <div><label className="label" htmlFor={`a-${plan.key}`}>Yearly price, $ ex GST</label><input id={`a-${plan.key}`} name="annual" required inputMode="decimal" defaultValue={cents(form?.annual_cents ?? 0)} className="field" /></div>
                  <div><label className="label" htmlFor={`s-${plan.key}`}>One-time setup fee, $ ex GST</label><input id={`s-${plan.key}`} name="setup" required inputMode="decimal" defaultValue={cents(form?.setup_fee_cents ?? 0)} className="field" /></div>
                  <details className="sm:col-span-2">
                    <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-slate-900">More options: item limit, start date, note</summary>
                    <div className="mt-2 grid gap-3 sm:grid-cols-2">
                      <div><label className="label" htmlFor={`l-${plan.key}`}>Active items per facility (blank = unlimited)</label><input id={`l-${plan.key}`} name="max_assets" inputMode="numeric" pattern="\d{0,6}" defaultValue={form?.max_assets ?? ""} className="field" /></div>
                      <div><label className="label" htmlFor={`w-${plan.key}`}>Start on a later date (blank = now)</label><input id={`w-${plan.key}`} name="when" type="date" className="field" /></div>
                      <div className="sm:col-span-2"><label className="label" htmlFor={`t-${plan.key}`}>Note, kept in the history (optional)</label><input id={`t-${plan.key}`} name="note" maxLength={300} defaultValue={draft?.note ?? ""} className="field" /></div>
                    </div>
                  </details>
                  <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                    <SubmitButton name="intent" value="publish" pendingText="Working…">Publish{draft ? " this price" : ""}</SubmitButton>
                    <SubmitButton name="intent" value="draft" pendingText="Working…" className="btn btn-secondary">Save draft only</SubmitButton>
                  </div>
                </PlanEditForm>
              )}
              {open && (
                <details className="mt-4 border-t border-slate-200 pt-2">
                  <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-slate-900">Throw away the {open.status === "scheduled" ? "scheduled" : "draft"} version</summary>
                  <form action={discardPlanVersionAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="plan" value={plan.key} /><input type="hidden" name="version" value={open.version} />
                    <label className="sr-only" htmlFor={`d-${plan.key}`}>Reason for discarding version {open.version}</label>
                    <input id={`d-${plan.key}`} name="reason" required minLength={5} maxLength={300} placeholder="Reason (kept in the history)" className="field w-64" />
                    <SubmitButton pendingText="Discarding…" className="btn btn-secondary">Throw away version {open.version}</SubmitButton>
                  </form>
                </details>
              )}
              <details className="mt-2"><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-slate-900">History</summary>
                <ul className="mt-2 divide-y divide-slate-200 text-sm">
                  {plan.versions.map((v) => (
                    <li key={v.version} className="py-2">v{v.version} <Badge tone={TONE[v.status]}>{statusLabel[v.status]}</Badge> {v.display_name} · {money(v.monthly_cents)} monthly · {money(v.annual_cents)} yearly · setup {money(v.setup_fee_cents)} · {items(v.max_assets)} items{v.published_at ? ` · published ${platformWhen(v.published_at)}` : ""}</li>
                  ))}
                </ul>
              </details>
            </section>
          );
        })}
        {paid.length === 0 && <EmptyState title="No plans to show" />}
        <section id="promotion-management" aria-labelledby="promotion-heading" className="card scroll-mt-5">
          <h2 id="promotion-heading" className="mb-2 text-lg font-bold text-slate-900">Discount codes</h2>
          <p className="text-sm text-slate-700">A code customers type when they pay. It is checked here, then applied by Stripe (test mode). A code cannot be edited: disable it and make a new one.</p>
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
          <details className="mt-4" open={promos.length === 0 ? true : undefined}>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-slate-900">Create a discount code</summary>
          <form action={createPromotionAction} className="mt-2 grid max-w-2xl gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="pc-code">Code customers type</label><input id="pc-code" name="code" required minLength={3} maxLength={30} placeholder="LAUNCH20" className="field" /></div>
            <div><label className="label" htmlFor="pc-applies">Takes money off</label><select id="pc-applies" name="applies_to" className="field" defaultValue="recurring"><option value="recurring">The plan price</option><option value="setup">The setup fee</option><option value="both">Both</option></select></div>
            <div><label className="label" htmlFor="pc-kind">Discount type</label><select id="pc-kind" name="kind" className="field" defaultValue="percent"><option value="percent">Percent off</option><option value="fixed">Dollars off</option></select></div>
            <div><label className="label" htmlFor="pc-amount">How much (a percent like 20, or dollars like 50)</label><input id="pc-amount" name="amount" required inputMode="decimal" className="field" /></div>
            <details className="sm:col-span-2">
              <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-slate-900">More options: how long, limits, one plan only, one customer only</summary>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div><label className="label" htmlFor="pc-name">Name for your records (blank = the code)</label><input id="pc-name" name="name" maxLength={80} className="field" /></div>
                <div><label className="label" htmlFor="pc-duration">Lasts</label><select id="pc-duration" name="duration" className="field" defaultValue="once"><option value="once">The first payment only</option><option value="repeating">A number of months</option><option value="forever">Every payment</option></select></div>
                <div><label className="label" htmlFor="pc-months">How many months (only for “a number of months”)</label><input id="pc-months" name="months" inputMode="numeric" className="field" /></div>
                <div><label className="label" htmlFor="pc-max">Total uses allowed (blank = no limit)</label><input id="pc-max" name="max" inputMode="numeric" className="field" /></div>
                <div><label className="label" htmlFor="pc-expires">Last day it can be used (blank = none)</label><input id="pc-expires" name="expires" type="date" className="field" /></div>
                <fieldset><legend className="label">Only these plans (none ticked = all)</legend>
                  {paid.map((plan) => {
                    const label = plan.versions.find((version) => version.status === "published")?.display_name ?? plan.key;
                    return <label key={plan.key} className="mr-3 inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="plans" value={plan.key} />{label}</label>;
                  })}</fieldset>
                <div className="sm:col-span-2"><label className="label" htmlFor="pc-org">Private offer for one customer (optional)</label>
                  <select id="pc-org" name="org" className="field" defaultValue=""><option value="">Everyone</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
                  {orgRes.error && <p className="mt-1 text-sm text-slate-700">Customer choices are unavailable. Refresh before creating a private code.</p>}</div>
                <div className="sm:col-span-2"><label className="label" htmlFor="pc-reason">Reason, kept in the history (optional)</label><input id="pc-reason" name="reason" maxLength={300} className="field" /></div>
              </div>
            </details>
            <div className="sm:col-span-2"><SubmitButton pendingText="Creating…">Create code</SubmitButton></div>
          </form>
          </details>
        </section>
        <details id="customer-pricing" className="card scroll-mt-5">
          <summary className="min-h-11 cursor-pointer py-2 text-lg font-bold text-slate-900">Individual customers: move to a new price, waive a setup fee</summary>
          <div className="mt-3 grid gap-4">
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
          </div>
        </details>
      </div>
    </>
  );
}
