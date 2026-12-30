"use client";

import { useId, useState } from "react";
import { checkoutAction } from "@/app/manage/billing/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { CustomerConsent, type CustomerConsentOptions } from "@/components/CustomerConsent";
import { capacityLabel } from "@/lib/billing/public-catalogue";
import type { Interval } from "@/lib/billing/plans";

export interface CheckoutPlan {
  key: string;
  name: string;
  monthly_cents: number;
  annual_cents: number;
  active_assets_per_facility: number | null;
  setupFeeCents: number | null;
}

const money = (cents: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(cents / 100);

export function CheckoutReview({ plans, currentPlan, currentInterval, facilities, consent }: {
  plans: CheckoutPlan[];
  currentPlan: string;
  currentInterval: Interval | null;
  facilities: number;
  consent?: CustomerConsentOptions;
}) {
  const [planKey, setPlanKey] = useState(() => plans.some((plan) => plan.key === currentPlan) ? currentPlan : "");
  const [interval, setInterval] = useState<Interval>(currentInterval ?? "monthly");
  const planInput = useId();
  const promoInput = useId();
  const summaryId = useId();
  const plan = plans.find((option) => option.key === planKey);
  const period = interval === "annual" ? "year" : "month";
  const unit = plan ? interval === "annual" ? plan.annual_cents : plan.monthly_cents : null;
  const recurring = unit === null ? null : unit * facilities;
  const setup = plan?.setupFeeCents ?? null;
  const firstPayment = recurring !== null && setup !== null ? recurring + setup : null;

  return (
    <form action={checkoutAction} className="mt-4 grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
      <div className="min-w-0 space-y-4">
        <div>
          <label htmlFor={planInput} className="label">Plan</label>
          <select id={planInput} name="plan" className="field" required value={planKey} onChange={(event) => setPlanKey(event.target.value)}>
            <option value="" disabled>Choose a plan</option>
            {plans.map((option) => <option key={option.key} value={option.key}>{option.name}</option>)}
          </select>
          {plan && <p className="mt-2 text-sm text-slate-700">{capacityLabel(plan)}. Unlimited staff.</p>}
        </div>
        <fieldset>
          <legend className="label">Billing period</legend>
          <div className="grid grid-cols-2 gap-2">
            {([["monthly", "Monthly"], ["annual", "Annual"]] as const).map(([value, label]) => (
              <label key={value} className="flex min-h-11 min-w-0 cursor-pointer flex-wrap items-center gap-x-2 rounded-xl border border-slate-400 bg-white p-2 text-sm font-semibold has-checked:border-brand-700 has-checked:bg-brand-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-700">
                <input className="size-4 shrink-0 accent-brand-700" type="radio" name="interval" value={value} checked={interval === value} onChange={() => setInterval(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <details className="rounded-xl border border-brand-line px-3">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold text-brand-900">Add a promotion code</summary>
          <label htmlFor={promoInput} className="label">Promotion code (optional)</label>
          <input id={promoInput} name="promotion_code" maxLength={30} autoComplete="off" autoCapitalize="characters" className="field mb-3" />
        </details>
      </div>

      <section aria-labelledby={summaryId} className="min-w-0 rounded-2xl border border-brand-line bg-brand-paper p-4 sm:p-5">
        <h3 id={summaryId} className="text-lg font-bold text-brand-900">Order summary</h3>
        {plan && recurring !== null ? (
          <div aria-live="polite" className="mt-3">
            <dl className="grid gap-3 text-sm">
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                <dt>{plan.name} subscription <span className="block text-slate-700">{facilities} {facilities === 1 ? "facility" : "facilities"}</span></dt>
                <dd className="font-semibold tabular-nums">{money(recurring)} / {period}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                <dt>One-off setup fee</dt>
                <dd className="font-semibold tabular-nums">{setup === null ? "Shown in Stripe" : setup === 0 ? "None" : money(setup)}</dd>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-brand-line pt-3">
                <dt className="font-semibold">{firstPayment === null ? "Subscription before setup" : "First payment before discounts"}</dt>
                <dd className="text-xl font-extrabold tabular-nums">{money(firstPayment ?? recurring)}</dd>
              </div>
            </dl>
            <p className="mt-1 text-sm text-slate-700">AUD, excluding GST. Stripe adds 10% GST at checkout.</p>
            <p className="mt-3 text-sm text-slate-700">Renews at {money(recurring)} per {period} until cancelled. Stripe shows the final amount before you pay.</p>
          </div>
        ) : <p className="mt-2 text-sm text-slate-700">Choose a plan and billing period to see your order summary.</p>}
        <div className="mt-4"><CustomerConsent {...consent} /></div>
        <SubmitButton className="btn w-full bg-brand-900 text-white enabled:hover:bg-slate-700 mt-4"
          pendingText="Opening Stripe…">{plan ? "Continue to secure payment" : "Choose a plan to continue"}</SubmitButton>
        <p className="mt-2 text-center text-sm text-slate-700">You’ll enter your payment details on Stripe.</p>
      </section>
    </form>
  );
}
