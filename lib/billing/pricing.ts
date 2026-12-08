import "server-only";
import { cache } from "react";
import { serverEnv } from "@/lib/env";
import { adminClient } from "@/lib/supabase/admin";
import { INTERVALS, SELF_SERVICE_PLANS, type Interval, type PlanKey } from "@/lib/billing/plans";
import { billingModeWith, planForPrice, priceIdFor, setupFeePriceId, type BillingMode } from "@/lib/billing/readiness";

/**
 * Where prices come from: the database first (prices the owner created and published in the operator portal), then the server's
 * settings as a fallback for the original version of each plan. Never from the browser.
 * Test and live Stripe keys have separate prices, so the database lookup is for the mode of the configured key.
 */
interface PublishedPrices { version: number; setup_fee_cents: number; monthly: string | null; annual: string | null; setup: string | null }

/** True when a Stripe key is set on this site (the key itself is never exposed). */
export const stripeConfigured = (): boolean => Boolean(serverEnv().STRIPE_SECRET_KEY);

export const keyIsLive = (): boolean => serverEnv().STRIPE_SECRET_KEY?.startsWith("sk_live_") === true;

const loadPublished = cache(async (): Promise<Partial<Record<PlanKey, PublishedPrices>>> => {
  const live = keyIsLive();
  const entries = await Promise.all(SELF_SERVICE_PLANS.map(async (plan) => {
    try {
      const { data, error } = await adminClient().rpc("stripe_price_ids", { p_plan: plan, p_livemode: live });
      return [plan, error || !data ? null : (data as PublishedPrices)] as const;
    } catch { return [plan, null] as const; }   // the database being unreachable falls back to settings, never to a guess
  }));
  return Object.fromEntries(entries.filter(([, v]) => v)) as Partial<Record<PlanKey, PublishedPrices>>;
});

/** The Stripe price to subscribe to for this plan and interval, or null when none has been set up. */
export async function resolvePriceId(plan: PlanKey, interval: Interval): Promise<string | null> {
  const db = (await loadPublished())[plan];
  return (interval === "annual" ? db?.annual : db?.monthly) ?? priceIdFor(plan, interval);
}

/**
 * The one-time setup fee price for this plan. If the published version has a fee but its Stripe price is missing, NOTHING is charged
 * rather than falling back to an old price of a different amount; the portal refuses to publish in that state anyway.
 */
export async function resolveSetupPriceId(plan: PlanKey): Promise<string | null> {
  const db = (await loadPublished())[plan];
  if (db?.setup) return db.setup;
  if (db && db.setup_fee_cents > 0) return null;
  return setupFeePriceId();   // the original versions carried one shared fee from settings
}

/** Our plan (and version, when the price was created in the portal) for a Stripe price, in any mode. */
export async function planForStripePrice(priceId: string): Promise<{ plan: string; version: number | null } | null> {
  try {
    const { data } = await adminClient().rpc("plan_for_stripe_price", { p_price_id: priceId });
    const d = data as { plan_key?: string; version?: number } | null;
    if (d?.plan_key) return { plan: d.plan_key, version: typeof d.version === "number" ? d.version : null };
  } catch { /* fall through to settings */ }
  const fromSettings = planForPrice(priceId);
  return fromSettings ? { plan: fromSettings, version: null } : null;
}

/** Whether online purchase is available: keys present and every plan has a price for both intervals (from the portal or settings). */
export async function currentBillingMode(): Promise<BillingMode> {
  const env = serverEnv() as unknown as Record<string, unknown>;
  if (typeof env.STRIPE_SECRET_KEY !== "string" || !env.STRIPE_WEBHOOK_SECRET) return "enquiry";
  const all = await Promise.all(SELF_SERVICE_PLANS.flatMap((p) => INTERVALS.map((i) => resolvePriceId(p, i))));
  return billingModeWith(env, all.every(Boolean));
}
