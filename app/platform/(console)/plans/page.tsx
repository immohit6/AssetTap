import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { centsToDollars } from "@/lib/billing/money";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { archivePlanAction, createPlanAction, reorderPlansAction, setBaselineAction, setPlanFeaturesAction, updateCustomPlanAction } from "./actions";

export const metadata: Metadata = { title: "Plans", robots: { index: false, follow: false } };

type FState = "development" | "internal_testing" | "pilot" | "available" | "deprecated" | "disabled";
interface PlanRow {
  key: string; name: string; is_public: boolean; archived: boolean; custom: boolean; sort_order: number; version: number;
  max_facilities: number | null; max_assets: number | null; max_staff: number | null; max_kiosks: number | null; monthly_cents: number; annual_cents: number;
  features: { key: string; name: string; state: FState; core: boolean }[]; organisations: number; facilities: number;
}
interface Feature { key: string; name: string; category: string; state: FState; core: boolean; requires: string[] }
const STATE_LABEL: Record<FState, string> = { development: "In development", internal_testing: "Internal testing", pilot: "Pilot", available: "Available", deprecated: "Deprecated", disabled: "Disabled" };
const lim = (n: number | null) => (n === null ? "Unlimited" : String(n));
const money = (c: number) => `$${centsToDollars(c)}`;

/**
 * Plans: the public plans (their prices and limits change through plan versions on the pricing page), and custom private plans the owner can build.
 * A custom plan is never sold from the website; the owner gives it to a customer. Platform owners only.
 */
export default async function PlansPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const [plansRes, featuresRes] = await Promise.all([supabase.rpc("platform_plans_overview"), supabase.rpc("platform_features_overview")]);
  if (plansRes.error || featuresRes.error) return <Alert tone="danger">Could not load plans. Please try again.</Alert>;
  const plans = (plansRes.data ?? []) as PlanRow[];
  const features = (featuresRes.data ?? []) as Feature[];
  const pub = plans.filter((p) => p.is_public);
  const custom = plans.filter((p) => p.custom);
  const onEvery = new Set(features.filter((f) => pub.length > 0 && pub.every((p) => p.features.some((x) => x.key === f.key))).map((f) => f.key));
  const system = plans.filter((p) => !p.is_public && !p.custom);
  return (
    <>
      <PageHeader title="Plans" intro="Public plans are sold on the website; change their prices and limits on the pricing page (new versions keep existing customers on their price). Custom plans are private: you build them here and give them to a customer or facility. Every change needs a fresh authenticator code and is logged." />
      <Notice ok={sp.ok} error={sp.error} />
      <div className="mt-4 grid gap-6">
        <Card title="Included in every plan">
          <p className="text-sm text-slate-700">Tick what every public plan gets. The website shows exactly this, and a customer who subscribes on their own gets what they were shown. Anything extra for one plan is set on that plan below. A feature cannot be taken off every plan once customers are on a plan that has it.</p>
          <form action={setBaselineAction} className="mt-3 grid gap-3">
            <fieldset>
              <legend className="label">Features every plan gets</legend>
              <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                {features.filter((f) => f.state === "available" || f.core || onEvery.has(f.key)).map((f) => (
                  <label key={f.key} className="flex items-center gap-1 text-sm text-slate-800">
                    <input type="checkbox" name="features" value={f.key} defaultChecked={f.core || onEvery.has(f.key)} />
                    {f.name}{f.core && <span className="text-slate-600"> (always on)</span>}
                  </label>
                ))}
              </div>
            </fieldset>
            <div><label className="label" htmlFor="baseline-reason">Reason</label><input id="baseline-reason" name="reason" required minLength={5} maxLength={300} className="field max-w-xl" /></div>
            <SubmitButton pendingText="Saving…">Save what every plan gets</SubmitButton>
          </form>
        </Card>

        <Card title="Public plans, in the order shown on the website">
          <form action={reorderPlansAction} className="grid gap-3">
            <ul className="divide-y divide-slate-200">
              {pub.map((p) => (
                <li key={p.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-semibold text-slate-900">{p.name} <span className="text-sm font-normal text-slate-600">({p.key}, version {p.version})</span></p>
                    <p className="text-sm text-slate-700">{money(p.monthly_cents)} a month, {money(p.annual_cents)} a year (ex GST). {lim(p.max_assets)} items per facility. {p.features.length} features. {p.organisations} {p.organisations === 1 ? "organisation" : "organisations"}, {p.facilities} {p.facilities === 1 ? "facility" : "facilities"}.</p>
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
          </form>
        </Card>

        {pub.map((p) => (
          <FeatureCard key={p.key} plan={p} features={features} editable={false} />
        ))}

        <Card title="Create a plan">
          <form action={createPlanAction} className="grid max-w-xl gap-3">
            <p className="text-sm text-slate-700">Starts as a private copy of an existing plan (its limits, prices and features), which you can then change. It is never shown on the website.</p>
            <div><label className="label" htmlFor="new-name">Name</label><input id="new-name" name="name" required minLength={3} maxLength={40} className="field" /></div>
            <div><label className="label" htmlFor="new-copy">Copy from</label>
              <select id="new-copy" name="copy_from" className="field" defaultValue="professional">
                {plans.filter((p) => !p.archived).map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
              </select></div>
            <div><label className="label" htmlFor="new-reason">Reason</label><input id="new-reason" name="reason" required minLength={5} maxLength={300} className="field" /></div>
            <SubmitButton pendingText="Creating…">Create the plan</SubmitButton>
          </form>
        </Card>

        {custom.map((p) => (
          <Card key={p.key} title={`${p.name}${p.archived ? " (archived)" : ""}`}>
            <p className="text-sm text-slate-700">Key {p.key}. Private. {p.organisations} {p.organisations === 1 ? "organisation" : "organisations"}, {p.facilities} {p.facilities === 1 ? "facility" : "facilities"} on it.</p>
            {!p.archived && (
              <form action={updateCustomPlanAction} className="mt-3 grid gap-3 sm:grid-cols-2">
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
              </form>
            )}
            <form action={archivePlanAction} className="mt-4 grid max-w-xl gap-2">
              <input type="hidden" name="plan" value={p.key} />
              <input type="hidden" name="archived" value={p.archived ? "false" : "true"} />
              <label className="label" htmlFor={`ar-${p.key}`}>Reason to {p.archived ? "restore" : "archive"} this plan</label>
              <input id={`ar-${p.key}`} name="reason" required minLength={5} maxLength={300} className="field" />
              <SubmitButton pendingText="Saving…">{p.archived ? "Restore the plan" : "Archive the plan"}</SubmitButton>
            </form>
            {!p.archived && <div className="mt-6"><FeatureForm plan={p} features={features} /></div>}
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

function FeatureCard({ plan, features, editable }: { plan: PlanRow; features: Feature[]; editable: boolean }) {
  return (
    <Card title={`${plan.name}: features`}>
      {editable ? <FeatureForm plan={plan} features={features} /> : (
        <>
          <ul className="flex flex-wrap gap-2">{plan.features.map((f) => <li key={f.key}><Badge tone={f.core ? "info" : "neutral"}>{f.name}</Badge></li>)}</ul>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-slate-900">Change the features of this public plan</summary>
            <div className="mt-3"><FeatureForm plan={plan} features={features} /></div>
          </details>
        </>
      )}
    </Card>
  );
}

/** Tick the features. Core features are always on. Only Available features can be added to a public plan; Pilot ones may also go on a custom plan. */
function FeatureForm({ plan, features }: { plan: PlanRow; features: Feature[] }) {
  const have = new Set(plan.features.map((f) => f.key));
  const allowed = (f: Feature) => (plan.is_public ? f.state === "available" : f.state === "available" || f.state === "pilot");
  const groups = new Map<string, Feature[]>();
  for (const f of features) groups.set(f.category, [...(groups.get(f.category) ?? []), f]);
  return (
    <form action={setPlanFeaturesAction} className="grid gap-3">
      <input type="hidden" name="plan" value={plan.key} />
      {[...groups.entries()].map(([category, list]) => (
        <fieldset key={category}>
          <legend className="label">{category}</legend>
          <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
            {list.map((f) => {
              const on = have.has(f.key);
              const disabled = f.core || (!allowed(f) && !on);
              return (
                <label key={f.key} className="flex items-center gap-1 text-sm text-slate-800">
                  <input type="checkbox" name="features" value={f.key} defaultChecked={on || f.core} disabled={disabled && !on && !f.core} />
                  {f.name}
                  {f.core && <span className="text-slate-600"> (always on)</span>}
                  {!f.core && f.state !== "available" && <span className="text-slate-600"> ({STATE_LABEL[f.state]})</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <p className="text-sm text-slate-600">What a feature needs must be ticked too. Features cannot be taken away while customers are on the plan.</p>
      <div><label className="label" htmlFor={`fr-${plan.key}`}>Reason</label><input id={`fr-${plan.key}`} name="reason" required minLength={5} maxLength={300} className="field max-w-xl" /></div>
      <SubmitButton pendingText="Saving…">Save the features</SubmitButton>
    </form>
  );
}
