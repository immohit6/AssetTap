import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext } from "@/lib/auth";
import { currentBillingMode } from "@/lib/billing/pricing";
import { changePlanAction } from "@/app/manage/billing/actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Change plan" };

type CatalogueFeature = { key: string; name: string; release_status: string };
type CataloguePlan = { key: string; name: string; monthly_cents: number; annual_cents: number; tax_treatment: string; active_assets_per_facility: number | null; features: CatalogueFeature[] };
type PreviewAsset = { id: string; name: string; short_code: string; out: boolean; paused: boolean };
type Preview = {
  current: { plan: string; name: string; interval: string | null; status: string; price_cents: number | null; max_assets: number | null };
  new: { plan: string; name: string; interval: string; price_cents: number; max_assets: number | null };
  direction: "upgrade" | "downgrade" | "change"; quantity: number; monthly_change_cents: number;
  features_lost: string[]; features_gained: string[];
  facilities: { id: string; name: string; limit: number | null; active: number; paused: number; assets: PreviewAsset[] }[];
};

const PROBLEMS: Record<string, string> = {
  plan_invalid: "Choose one of the plans below.",
  plan_unavailable: "Online plan changes are not switched on yet. Contact AssetTap support to change your plan.",
  plan_refused: "Only owners can change the plan.",
  plan_reason: "Please tell us why you are moving to a smaller plan.",
  plan_keep_limit: "You chose more items to keep than the new plan allows at one of your facilities.",
  plan_same: "That is already your plan.",
  plan_no_subscription: "Plan changes here are for organisations with an active subscription. Contact AssetTap support.",
  plan_expired: "That took too long. Please start again.",
  plan_provider: "Stripe did not accept the change, so nothing has changed. Please try again, or contact AssetTap support.",
  plan_server: "Something went wrong. Nothing has changed. Please try again.",
};
const money = (c: number) => `$${(Math.abs(c) / 100).toFixed(2)}`;

export default async function ChangePlanPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const { supabase, orgId, can } = await getManagerContext();
  if (!can("manage_billing")) notFound();
  const online = (await currentBillingMode()) !== "enquiry";
  const { data: cat } = await supabase.rpc("get_plan_catalogue");
  const plans = ((cat as { plans?: CataloguePlan[] } | null)?.plans ?? []);
  const chosen = plans.find((p) => p.key === q.plan);
  const interval = q.interval === "annual" ? "annual" : "monthly";
  const problem = q.problem ? PROBLEMS[q.problem] : null;

  let preview: Preview | null = null;
  if (chosen) {
    const { data } = await supabase.rpc("plan_change_preview", { p_org: orgId, p_plan: chosen.key, p_interval: interval });
    preview = (data as Preview | null) ?? null;
  }
  const over = preview?.facilities.filter((f) => f.limit !== null && f.active + f.paused > f.limit) ?? [];

  return (
    <>
      <PageHeader title="Change plan" intro="Prices are per facility and exclude GST. Collecting and returning equipment is never blocked by a plan change." />
      <p className="mb-4"><Link className="underline" href="/manage/billing">Back to plan and billing</Link></p>
      {problem && <Alert tone="warning" className="mb-4">{problem}</Alert>}
      {!online && <Alert tone="info" className="mb-4">Online plan changes are not switched on yet. You can compare plans here; contact AssetTap support to change.</Alert>}

      <section aria-labelledby="plans" className="mb-6">
        <h2 id="plans" className="mb-2 text-lg font-semibold">Plans</h2>
        <ul className="grid gap-3 md:grid-cols-3">
          {plans.map((p) => {
            const current = preview ? preview.current.plan === p.key : false;
            return (
              <li key={p.key} className={`card ${chosen?.key === p.key ? "border-2 border-brand-600" : ""}`}>
                <p className="text-lg font-semibold">{p.name} {current && <Badge tone="success">Current</Badge>}</p>
                <p>{money(p.monthly_cents)} a month, or {money(p.annual_cents)} a year</p>
                <p className="text-sm text-slate-700">Up to {p.active_assets_per_facility ?? "unlimited"} active items per facility. Unlimited staff.</p>
                {p.features.filter((f) => f.release_status === "enabled").length > 0 && (
                  <ul className="mt-2 list-disc pl-5 text-sm">{p.features.filter((f) => f.release_status === "enabled").map((f) => <li key={f.key}>{f.name}</li>)}</ul>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link className="btn btn-secondary min-h-11" href={`/manage/billing/change?plan=${p.key}&interval=monthly`}>Monthly</Link>
                  <Link className="btn btn-secondary min-h-11" href={`/manage/billing/change?plan=${p.key}&interval=annual`}>Annual</Link>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {preview && (
        <form action={changePlanAction}>
          <input type="hidden" name="plan" value={preview.new.plan} />
          <input type="hidden" name="interval" value={preview.new.interval} />
          <Card title={`${preview.direction === "downgrade" ? "Moving down" : preview.direction === "upgrade" ? "Moving up" : "Changing"} to ${preview.new.name} (${preview.new.interval})`}>
            <dl className="grid gap-1 sm:grid-cols-2">
              <dt className="text-slate-700">Now</dt><dd>{preview.current.name}{preview.current.price_cents !== null ? `: ${money(preview.current.price_cents)} per facility per ${preview.current.interval === "annual" ? "year" : "month"}` : ""}</dd>
              <dt className="text-slate-700">After</dt><dd>{preview.new.name}: {money(preview.new.price_cents)} per facility per {preview.new.interval === "annual" ? "year" : "month"}</dd>
              <dt className="text-slate-700">Facilities</dt><dd>{preview.quantity}</dd>
              <dt className="text-slate-700">Change to your bill</dt>
              <dd>{preview.monthly_change_cents === 0 ? "No change" : `${preview.monthly_change_cents > 0 ? "About " + money(preview.monthly_change_cents) + " more" : "About " + money(preview.monthly_change_cents) + " less"} a month`} (Stripe adjusts the current period automatically)</dd>
              <dt className="text-slate-700">When</dt><dd>Straight away</dd>
            </dl>
            {preview.features_lost.length > 0 && <Alert tone="warning" className="mt-3">You will lose: {preview.features_lost.join(", ")}.</Alert>}
            {preview.features_gained.length > 0 && <p className="mt-3">You will gain: {preview.features_gained.join(", ")}.</p>}
          </Card>

          {preview.facilities.map((f) => {
            const total = f.active + f.paused;
            if (f.limit === null) return f.paused > 0 ? <Card key={f.id} title={f.name} className="mt-4"><p>All {f.paused} paused items will be switched back on, with the same labels.</p></Card> : null;
            if (total <= f.limit) return f.paused > 0 ? <Card key={f.id} title={f.name} className="mt-4"><p>{f.paused} paused {f.paused === 1 ? "item" : "items"} will be switched back on, with the same labels.</p></Card> : null;
            return (
              <Card key={f.id} title={f.name} className="mt-4">
                <p>The new plan allows <strong>{f.limit}</strong> active items here; you have <strong>{total}</strong>. Choose up to {f.limit} to keep active. The rest are <strong>paused</strong>: nothing is deleted, their history stays, items that are out can still be returned, and an upgrade switches them back on with the same labels.</p>
                <fieldset className="mt-3">
                  <legend className="sr-only">Items to keep active at {f.name}</legend>
                  <ul className="grid gap-1 sm:grid-cols-2">
                    {f.assets.map((a, i) => (
                      <li key={a.id}>
                        <label className="flex min-h-11 items-center gap-2">
                          <input type="checkbox" name="keep" value={a.id} defaultChecked={i < f.limit!} className="h-5 w-5" />
                          <span>{a.name} <span className="text-sm text-slate-600">{a.short_code}</span>{a.out && <> <Badge tone="warning">Out now</Badge></>}{a.paused && <> <Badge tone="neutral">Paused</Badge></>}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </fieldset>
              </Card>
            );
          })}

          <Card title="Confirm" className="mt-4">
            {(preview.direction === "downgrade" || over.length > 0) && (
              <label className="grid gap-1">
                <span>Why are you moving to a smaller plan? <span className="text-sm text-slate-600">(required)</span></span>
                <textarea name="reason" required maxLength={500} rows={3} className="input" />
              </label>
            )}
            {online ? (
              <div className="mt-3"><SubmitButton pendingText="Changing plan…">Change to {preview.new.name}</SubmitButton></div>
            ) : (
              <p className="mt-3 text-slate-700">Online plan changes are not switched on yet. Contact AssetTap support.</p>
            )}
          </Card>
        </form>
      )}
    </>
  );
}
