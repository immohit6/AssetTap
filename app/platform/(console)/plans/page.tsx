import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import type { PublicPlan } from "@/lib/billing/public-catalogue";
import { centsToDollars } from "@/lib/billing/money";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { PlanEditForm } from "../PlanEditForm";
import { archivePlanAction, createPlanAction, reorderPlansAction, setBaselineAction, setPlanFeaturesAction, updateCustomPlanAction } from "./actions";

export const metadata: Metadata = { title: "Plan builder", robots: { index: false, follow: false } };

type FState = "development" | "internal_testing" | "pilot" | "available" | "deprecated" | "disabled";
interface PlanRow {
  key: string; name: string; is_public: boolean; archived: boolean; custom: boolean; sort_order: number; version: number;
  max_facilities: number | null; max_assets: number | null; max_staff: number | null; max_kiosks: number | null; monthly_cents: number; annual_cents: number;
  features: { key: string; name: string; state: FState; core: boolean }[]; organisations: number; facilities: number;
}
interface Feature { key: string; name: string; category: string; state: FState; core: boolean; requires: string[] }
const STATE_LABEL: Record<FState, string> = { development: "In development", internal_testing: "Internal testing", pilot: "Pilot", available: "Available", deprecated: "Deprecated", disabled: "Disabled" };
const lim = (n: number | null) => (n === null ? "Unlimited" : String(n));
const money = centsToDollars;
const cell = "border-b border-slate-200 px-3 py-3 align-top";
const featureGrid = "mt-1 grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-2";

/**
 * Plans: the public plans (their prices and limits change through plan versions on the pricing page), and custom private plans the owner can build.
 * A custom plan is never sold from the website; the owner gives it to a customer. Platform owners only.
 */
export default async function PlansPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const [plansRes, featuresRes] = await Promise.all([
    supabase.rpc("platform_plans_overview"), supabase.rpc("platform_features_overview"),
  ]);
  if (plansRes.error || featuresRes.error) return <Alert tone="danger">Could not load plans. Please try again.</Alert>;
  const plans = (plansRes.data ?? []) as PlanRow[];
  const features = (featuresRes.data ?? []) as Feature[];
  const pub = plans.filter((p) => p.is_public && !p.archived);
  const previews = new Map(await Promise.all(pub.map(async plan => {
    const { data, error } = await supabase.rpc("platform_plan_preview", { p_plan: plan.key });
    const preview = data as { shown_publicly: boolean; entry: PublicPlan } | null;
    return [plan.key, error || !preview?.shown_publicly ? null : preview.entry] as const;
  })));
  const custom = plans.filter((p) => p.custom);
  const onEvery = new Set(features.filter((f) => pub.length > 0 && pub.every((p) => p.features.some((x) => x.key === f.key))).map((f) => f.key));
  const system = plans.filter((p) => !p.is_public && !p.custom);
  return (
    <>
      <PageHeader
        title="Plan builder"
        intro="Compare plans, check which features they include and manage private plans for individual customers."
        actions={<LinkButton href="/pricing">View public pricing</LinkButton>}
      />
      <Notice ok={sp.ok} error={sp.error} />
      <nav aria-label="Plan builder sections" className="mb-6 flex flex-wrap gap-2">
        {pub.length > 0 && <LinkButton href="#plan-features">Plan features</LinkButton>}
        <LinkButton href="#public-plans">Compare public plans</LinkButton>
        <LinkButton href="#private-plans">Private plans</LinkButton>
        <LinkButton href="/platform/pricing">Pricing versions and promotions</LinkButton>
      </nav>
      {pub.length > 0 && (
        <Card className="mb-6" as="section">
          <div id="plan-features" className="scroll-mt-5">
            <h2 className="text-xl font-bold text-slate-900">Plan features</h2>
            <p className="mt-1 text-sm text-slate-700">Choose a plan, switch features on or off, then save that plan’s changes.</p>
          </div>
          <div className="mt-4 grid gap-2">
            {pub.map((plan) => (
              <details key={plan.key} className="group rounded-xl border border-slate-200 bg-white open:border-brand-600">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 font-semibold text-brand-900 [&::-webkit-details-marker]:hidden">
                  <span>{plan.name}</span>
                  <span aria-hidden="true" className="size-2 shrink-0 rotate-45 border-r-2 border-b-2 group-open:rotate-225" />
                </summary>
                <div className="border-t border-slate-200 p-3 sm:p-4">
                  <FeatureForm plan={plan} features={features} />
                </div>
              </details>
            ))}
          </div>
        </Card>
      )}
      <section id="public-plans" aria-labelledby="public-plan-heading" className="scroll-mt-5">
        <h2 id="public-plan-heading" className="mb-2 text-xl font-bold text-slate-900">Compare public plans</h2>
        <p className="mb-4 text-sm text-slate-700">Prices and item limits come from the published customer preview. Select a version to review changes before publishing.</p>
        {pub.length > 0 ? <PublicPlanComparison plans={pub} features={features} previews={previews} /> : <EmptyState title="No public plans to compare" />}
      </section>
      <div className="mt-6 grid gap-6">
        {pub.length > 0 && <Card title="Included in every plan">
          <p className="text-sm text-slate-700">Use this when a feature should be included in every public plan. To change one plan, use Plan features above. Existing customers’ access is protected when you save.</p>
          <PlanEditForm action={setBaselineAction} className="mt-3 grid gap-3" showCleanStatus>
            <fieldset>
              <legend className="label">Features every plan gets</legend>
              <div className={featureGrid}>
                {features.filter((f) => f.state === "available" || f.core || onEvery.has(f.key)).map((f) => (
                  <FeatureOption key={f.key} feature={f} features={features} checked={onEvery.has(f.key)} disabled={false} />
                ))}
              </div>
            </fieldset>
            <div><label className="label" htmlFor="baseline-reason">Reason</label><input id="baseline-reason" name="reason" required minLength={5} maxLength={300} className="field max-w-xl" /></div>
            <SubmitButton pendingText="Saving…">Save what every plan gets</SubmitButton>
          </PlanEditForm>
        </Card>}

        {pub.length > 0 && <Card title="Website display order">
          <PlanEditForm action={reorderPlansAction} className="grid gap-3">
            <ul className="divide-y divide-slate-200">
              {pub.map((p) => (
                <li key={p.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-semibold text-slate-900">{p.name}</p>
                    <p className="text-sm text-slate-700">Current position {p.sort_order}</p>
                  </div>
                  <div>
                    <label className="label" htmlFor={`pos-${p.key}`}>Position</label>
                    <input id={`pos-${p.key}`} name={`pos_${p.key}`} type="number" min={1} max={99} defaultValue={p.sort_order} className="field w-20" />
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-sm text-slate-600">The order also decides what counts as an upgrade and what counts as a downgrade.</p>
            <div><label className="label" htmlFor="reorder-reason">Reason</label><input id="reorder-reason" name="reason" required minLength={5} maxLength={300} className="field max-w-xl" /></div>
            <SubmitButton pendingText="Saving…">Save the order</SubmitButton>
          </PlanEditForm>
        </Card>}

        <section id="private-plans" aria-labelledby="private-plan-heading" className="scroll-mt-5">
          <h2 id="private-plan-heading" className="mb-2 text-xl font-bold text-slate-900">Private plans</h2>
          <p className="text-sm text-slate-700">Private plans are assigned to customers or facilities from their own records.</p>
        </section>
        <Card title="Create a private plan">
          {plans.some((plan) => !plan.archived) ? <form action={createPlanAction} className="grid max-w-xl gap-3">
            <p className="text-sm text-slate-700">Starts as a private copy of an existing plan (its limits, prices and features), which you can then change. It is never shown on the website.</p>
            <div><label className="label" htmlFor="new-name">Name</label><input id="new-name" name="name" required minLength={3} maxLength={40} className="field" /></div>
            <div><label className="label" htmlFor="new-copy">Copy from</label>
              <select id="new-copy" name="copy_from" className="field" defaultValue={plans.some((p) => p.key === "professional" && !p.archived) ? "professional" : plans.find((p) => !p.archived)?.key}>
                {plans.filter((p) => !p.archived).map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
              </select></div>
            <div><label className="label" htmlFor="new-reason">Reason</label><input id="new-reason" name="reason" required minLength={5} maxLength={300} className="field" /></div>
            <SubmitButton pendingText="Creating…">Create the plan</SubmitButton>
          </form> : <p className="text-sm text-slate-700">No active plan is available to copy.</p>}
        </Card>

        {custom.map((p) => (
          <Card key={p.key} title={`${p.name}${p.archived ? " (archived)" : ""}`}>
            <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700"><Badge>Private</Badge>{p.archived && <Badge>Archived</Badge>} <span>{p.organisations} {p.organisations === 1 ? "organisation" : "organisations"} · {p.facilities} {p.facilities === 1 ? "facility" : "facilities"}</span></p>
            {!p.archived && (
              <PlanEditForm action={updateCustomPlanAction} className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="plan" value={p.key} />
                <div className="sm:col-span-2"><label className="label" htmlFor={`n-${p.key}`}>Name</label><input id={`n-${p.key}`} name="name" required minLength={3} maxLength={40} defaultValue={p.name} className="field" /></div>
                <div><label className="label" htmlFor={`mf-${p.key}`}>Facilities (blank = unlimited)</label><input id={`mf-${p.key}`} name="max_facilities" inputMode="numeric" defaultValue={p.max_facilities ?? ""} className="field" /></div>
                <div><label className="label" htmlFor={`ma-${p.key}`}>Items per facility (blank = unlimited)</label><input id={`ma-${p.key}`} name="max_assets" inputMode="numeric" defaultValue={p.max_assets ?? ""} className="field" /></div>
                <div><label className="label" htmlFor={`ms-${p.key}`}>Staff (blank = unlimited)</label><input id={`ms-${p.key}`} name="max_staff" inputMode="numeric" defaultValue={p.max_staff ?? ""} className="field" /></div>
                <div><label className="label" htmlFor={`mk-${p.key}`}>Shared tablets (blank = unlimited)</label><input id={`mk-${p.key}`} name="max_kiosks" inputMode="numeric" defaultValue={p.max_kiosks ?? ""} className="field" /></div>
                <div><label className="label" htmlFor={`pm-${p.key}`}>Monthly price, dollars ex GST</label><input id={`pm-${p.key}`} name="monthly" required inputMode="decimal" defaultValue={centsToDollars(p.monthly_cents)} className="field" /></div>
                <div><label className="label" htmlFor={`pa-${p.key}`}>Annual price, dollars ex GST</label><input id={`pa-${p.key}`} name="annual" required inputMode="decimal" defaultValue={centsToDollars(p.annual_cents)} className="field" /></div>
                <div className="sm:col-span-2"><label className="label" htmlFor={`r-${p.key}`}>Reason</label><input id={`r-${p.key}`} name="reason" required minLength={5} maxLength={300} className="field" /></div>
                <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">Save the plan</SubmitButton></div>
              </PlanEditForm>
            )}
            {!p.archived && <div className="mt-6 border-t border-slate-200 pt-4">
              <h3 className="mb-3 text-lg font-semibold text-brand-900">Plan features</h3>
              <FeatureForm plan={p} features={features} />
            </div>}
            <form action={archivePlanAction} className="mt-4 grid max-w-xl gap-2">
              <input type="hidden" name="plan" value={p.key} />
              <input type="hidden" name="archived" value={p.archived ? "false" : "true"} />
              <label className="label" htmlFor={`ar-${p.key}`}>Reason to {p.archived ? "restore" : "archive"} this plan</label>
              <input id={`ar-${p.key}`} name="reason" required minLength={5} maxLength={300} className="field" />
              <SubmitButton pendingText="Saving…">{p.archived ? "Restore the plan" : "Archive the plan"}</SubmitButton>
            </form>
          </Card>
        ))}

        {system.length > 0 && (
          <Card title="System plans">
            <ul className="text-sm text-slate-700">
              {system.map((p) => <li key={p.key}>{p.name} ({p.key}): {p.features.length} features, {p.organisations} organisations. Not editable here.</li>)}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}

function PublicPlanComparison({ plans, features, previews }: { plans: PlanRow[]; features: Feature[]; previews: Map<string, PublicPlan | null> }) {
  const included = features.filter((f) => f.core || plans.some((p) => p.features.some((item) => item.key === f.key)));
  function price(plan: PlanRow, field: "monthly_cents" | "annual_cents" | "setup_fee_cents") {
    const preview = previews.get(plan.key);
    return preview ? money(preview[field]) : "Unavailable";
  }
  const stats: { label: string; value: (plan: PlanRow) => string }[] = [
    { label: "Monthly price", value: (plan) => price(plan, "monthly_cents") },
    { label: "Annual price", value: (plan) => price(plan, "annual_cents") },
    { label: "One-time setup fee", value: (plan) => price(plan, "setup_fee_cents") },
    { label: "Items per facility", value: (plan) => { const preview = previews.get(plan.key); return preview ? lim(preview.active_assets_per_facility) : "Unavailable"; } },
    { label: "Facilities per account", value: (plan) => lim(plan.max_facilities) },
    { label: "Staff limit", value: (plan) => lim(plan.max_staff) },
    { label: "Shared tablet limit", value: (plan) => lim(plan.max_kiosks) },
    { label: "Organisations on this plan", value: (plan) => String(plan.organisations) },
    { label: "Facilities on this plan", value: (plan) => String(plan.facilities) },
  ];
  return (
    <>
      <p className="mb-2 text-sm text-slate-700 lg:hidden">Scroll across the table to see all plans.</p>
      <div role="region" aria-label="Public plan comparison" tabIndex={0} className="relative max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[38rem] text-left text-sm">
          <caption className="sr-only">Published prices, limits and included features by plan</caption>
          <thead className="bg-brand-50">
            <tr><th className={cell} scope="col">Price, limits and access</th>{plans.map((plan) => (
              <th className={cell} scope="col" key={plan.key}>
                <p className="text-base font-bold">{plan.name}</p>
                <Link href={`/platform/pricing#version-${plan.key}`} className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">Version {plan.version}<span className="sr-only"> of {plan.name}</span></Link>
              </th>
            ))}</tr>
          </thead>
          <tbody>
            {stats.map(({ label, value }) => <tr key={label}>
              <th scope="row" className={`${cell} font-semibold`}>{label}</th>
              {plans.map((plan) => <td className={cell} key={plan.key}>{value(plan)}</td>)}
            </tr>)}
            {included.map((feature) => <tr key={feature.key}>
              <th scope="row" className={`${cell} font-semibold`}>{feature.name}
                {feature.requires.length > 0 && <p className="mt-1 text-xs font-normal text-slate-700">{requirements(feature, features)}</p>}
              </th>
              {plans.map((plan) => <td className={cell} key={plan.key}>
                {feature.core ? <Badge tone="info">Always included</Badge> : plan.features.some((f) => f.key === feature.key)
                  ? <Badge tone={feature.state === "available" ? "success" : "neutral"}>{feature.state === "available" ? "Included" : STATE_LABEL[feature.state]}</Badge> : "—"}
              </td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
    </>
  );
}

function requirements(feature: Feature, features: Feature[]) {
  const names = feature.requires.map((key) => features.find((item) => item.key === key)?.name ?? key.replaceAll("_", " "));
  return `Requires ${names.join(", ")}`;
}

function FeatureOption({ feature, features, checked, disabled }: { feature: Feature; features: Feature[]; checked: boolean; disabled: boolean }) {
  if (feature.core) return (
    <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 text-sm">
      <input type="hidden" name="features" value={feature.key} />
      {feature.name}
      <Badge tone="info">Always included</Badge>
    </div>
  );

  return (
    <label className="grid min-h-16 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 has-checked:border-brand-600 has-checked:bg-brand-50 has-disabled:cursor-not-allowed has-disabled:bg-slate-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus">
      <input className="peer sr-only" type="checkbox" role="switch" name="features" value={feature.key} defaultChecked={checked} disabled={disabled} />
      <span>
        <span className="block font-semibold">{feature.name}</span>
        {feature.state !== "available" && <span className="block text-slate-700">{STATE_LABEL[feature.state]}</span>}
        {feature.requires.length > 0 && <span className="block text-slate-700">{requirements(feature, features)}</span>}
      </span>
      <span aria-hidden="true" className="flex items-center gap-2 text-xs font-semibold text-slate-700 peer-checked:hidden">
        <span className="grid h-6 w-10 items-center rounded-full border border-slate-500 bg-slate-100 p-0.5"><span className="size-4 rounded-full bg-slate-600" /></span>
        <span className="w-6">Off</span>
      </span>
      <span aria-hidden="true" className="hidden items-center gap-2 text-xs font-semibold text-brand-900 peer-checked:flex">
        <span className="grid h-6 w-10 items-center justify-items-end rounded-full border border-brand-700 bg-brand-700 p-0.5"><span className="size-4 rounded-full bg-white" /></span>
        <span className="w-6">On</span>
      </span>
    </label>
  );
}

/** Tick the features. Core features are always on. Only Available features can be added to a public plan; Pilot ones may also go on a custom plan. */
function FeatureForm({ plan, features }: { plan: PlanRow; features: Feature[] }) {
  const have = new Set(plan.features.map((f) => f.key));
  const allowed = (f: Feature) => (plan.is_public ? f.state === "available" : f.state === "available" || f.state === "pilot");
  const groups = new Map<string, Feature[]>();
  for (const f of features) groups.set(f.category, [...(groups.get(f.category) ?? []), f]);
  return (
    <PlanEditForm action={setPlanFeaturesAction} className="grid gap-3" showCleanStatus>
      <input type="hidden" name="plan" value={plan.key} />
      {[...groups.entries()].map(([category, list]) => (
        <fieldset key={category}>
          <legend className="label">{category}</legend>
          <div className={featureGrid}>
            {list.map((feature) => (
              <FeatureOption key={feature.key} feature={feature} features={features} checked={have.has(feature.key)} disabled={!allowed(feature) && !have.has(feature.key)} />
            ))}
          </div>
        </fieldset>
      ))}
      <p className="text-sm text-slate-600">Turn on required features together. Asset Tap checks dependencies and protects existing customer access when you save.</p>
      <div><label className="label" htmlFor={`fr-${plan.key}`}>Reason</label><input id={`fr-${plan.key}`} name="reason" required minLength={5} maxLength={300} className="field max-w-xl" /></div>
      <SubmitButton pendingText="Saving features…">Save features for {plan.name}</SubmitButton>
    </PlanEditForm>
  );
}
