import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext } from "@/lib/auth";
import { currentBillingMode } from "@/lib/billing/pricing";
import { quoteUpgrade, type UpgradeQuoteResult } from "@/lib/billing/upgrade";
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
  plan_unavailable: "Online plan changes are not switched on yet. Contact Asset Tap support to change your plan.",
  plan_refused: "Only owners can change the plan.",
  plan_reason: "Please tell us why you are moving to a smaller plan.",
  plan_keep_limit: "You chose more items to keep than the new plan allows at one of your facilities.",
  plan_same: "That is already your plan.",
  plan_no_subscription: "Plan changes here are for organisations with an active subscription. Contact Asset Tap support.",
  plan_expired: "That took too long. Please start again.",
  plan_provider: "We couldn’t complete the payment, so your plan hasn’t changed. Check your card, try another or contact Asset Tap support.",
  plan_server: "Something went wrong. Nothing has changed. Please try again.",
  plan_busy: "Another billing action for your organisation is still in progress. Wait a minute, check the billing page, then try again.",
  plan_quote_changed: "The amount due today has gone up since you looked. Nothing was charged. Review the new amount and confirm again.",
};
const money = (c: number) => `$${(Math.abs(c) / 100).toFixed(2)}`;

function nextBillCopy(preview: Preview) {
  if (preview.current.interval !== preview.new.interval) {
    return "Changing the billing period can change when Stripe bills you. Contact Asset Tap support if you need to confirm when the adjustment applies.";
  }
  if (preview.direction === "downgrade") {
    return "Nothing to pay today. Any credit for unused time is applied to your next invoice as a billing credit. Contact Asset Tap support if you need to ask about a card refund.";
  }
  return "Nothing to pay today. Any adjustment is applied to your next invoice.";
}
const QUOTE_PROBLEMS: Record<Exclude<Extract<UpgradeQuoteResult, { ok: false }>["code"], "not_an_upgrade">, string> = {
  invalid: "Choose one of the plans shown.",
  unavailable: "Online plan changes are unavailable. Contact Asset Tap support.",
  refused: "Only owners can change the plan.",
  no_subscription: "Plan changes here are for organisations with an active subscription.",
  provider_error: "We couldn’t confirm today’s amount. Your plan hasn’t changed. Refresh to try again.",
};

export default async function ChangePlanPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const { supabase, orgId, can, facility } = await getManagerContext();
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
  const upgrade = preview?.direction === "upgrade";
  const quote = preview && upgrade && online ? await quoteUpgrade(supabase, orgId, preview.new.plan, preview.new.interval) : null;
  const charge = quote?.ok ? quote : null;
  const canConfirm = online && (!upgrade || charge !== null);
  const period = preview?.new.interval === "annual" ? "year" : "month";
  const renewalDate = charge?.quote.renewsAt ? new Intl.DateTimeFormat("en-AU", { dateStyle: "long", timeZone: facility.timezone }).format(new Date(charge.quote.renewsAt)) : null;

  return (
    <>
      <PageHeader title="Change plan" intro="Prices are per facility and exclude GST. Collecting and returning equipment is never blocked by a plan change." />
      <p className="mb-4"><Link className="underline" href="/manage/billing">Back to plan and billing</Link></p>
      {problem && <Alert tone="warning" className="mb-4">{problem}</Alert>}
      {!online && <Alert tone="info" className="mb-4">Online plan changes are not switched on yet. You can compare plans here; contact Asset Tap support to change.</Alert>}

      <section aria-labelledby="plans" className="mb-6">
        <h2 id="plans" className="mb-2 text-lg font-semibold">Plans</h2>
        {plans.length === 0 && <Alert tone="warning">We couldn’t load the available plans. Refresh to try again.</Alert>}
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

      {chosen && !preview && <Alert tone="warning">We couldn’t load the details for {chosen.name}. Refresh to try again.</Alert>}
      {preview && (
        <form action={changePlanAction}>
          <input type="hidden" name="plan" value={preview.new.plan} />
          <input type="hidden" name="interval" value={preview.new.interval} />
          <Card title={`${preview.direction === "downgrade" ? "Moving down" : preview.direction === "upgrade" ? "Moving up" : "Changing"} to ${preview.new.name} (${preview.new.interval})`}>
            {charge && (
              <div className="mb-4 rounded-xl border border-brand-line bg-brand-50 p-4">
                <p className="text-xl font-bold text-brand-900">{charge.quote.dueTodayCents === 0 ? "Nothing to pay today" : `Pay ${money(charge.quote.dueTodayCents)} today`}</p>
                <p className="mt-1 text-sm text-slate-700">Today’s amount covers the rest of this billing period on your new plan, after credit for the unused days on your current plan.</p>
                <p className="mt-2 font-semibold">{renewalDate ? `From ${renewalDate}` : "At your next renewal"}: {money(charge.newPriceCents)} per facility per {period}{charge.quantity > 1 && ` (${money(charge.newPriceCents * charge.quantity)} for ${charge.quantity} facilities)`}.</p>
                <p className="text-sm text-slate-700">{charge.quote.dueTodayCents === 0 ? "Plan prices are in AUD, excluding GST." : charge.quote.taxCents > 0 ? `Today’s amount is in AUD and includes ${money(charge.quote.taxCents)} GST. Plan prices exclude GST.` : "Today’s amount is in AUD, with no GST added. Plan prices exclude GST."}</p>
              </div>
            )}
            {quote && !quote.ok && <Alert tone="warning" className="mb-4">{quote.code === "not_an_upgrade" ? "The plan details changed while you were viewing this page. Refresh to check the latest cost." : QUOTE_PROBLEMS[quote.code]}</Alert>}
            <dl className="grid gap-1 sm:grid-cols-2">
              <dt className="text-slate-700">Now</dt><dd>{preview.current.name}{preview.current.price_cents !== null ? `: ${money(preview.current.price_cents)} per facility per ${preview.current.interval === "annual" ? "year" : "month"}` : ""}</dd>
              <dt className="text-slate-700">After</dt><dd>{preview.new.name}: {money(preview.new.price_cents)} per facility per {preview.new.interval === "annual" ? "year" : "month"}</dd>
              <dt className="text-slate-700">Facilities</dt><dd>{preview.quantity}</dd>
              {!upgrade && <><dt className="text-slate-700">Change to your bill</dt><dd>{nextBillCopy(preview)}</dd></>}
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
            {canConfirm ? (
              <div className="mt-3"><SubmitButton pendingText={charge ? "Confirming your upgrade…" : "Changing plan…"}>{charge ? (charge.quote.dueTodayCents === 0 ? `Confirm upgrade to ${preview.new.name}` : `Upgrade and pay ${money(charge.quote.dueTodayCents)} now`) : `Change to ${preview.new.name}`}</SubmitButton></div>
            ) : (
              <p className="mt-3 text-slate-700">{online ? "You’ll be able to confirm once today’s amount is available." : "Contact Asset Tap support to change plans."}</p>
            )}
          </Card>
        </form>
      )}
    </>
  );
}
