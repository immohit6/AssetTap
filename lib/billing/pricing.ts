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

/** What the database said about a plan: its published version, "none" when there is no published version, or "error" when it could not be read. */
type PublishedState = PublishedPrices | "none" | "error";

const loadPublished = cache(async (): Promise<Record<PlanKey, PublishedState>> => {
  const live = keyIsLive();
  const entries = await Promise.all(SELF_SERVICE_PLANS.map(async (plan): Promise<readonly [PlanKey, PublishedState]> => {
    try {
      const { data, error } = await adminClient().rpc("stripe_price_ids", { p_plan: plan, p_livemode: live });
      if (error) return [plan, "error"];
      return [plan, data ? (data as PublishedPrices) : "none"];
    } catch { return [plan, "error"]; }   // an unreadable catalogue is never answered with an older price: checkout stays off until it can be read
  }));
  return Object.fromEntries(entries) as Record<PlanKey, PublishedState>;
});

/**
 * The Stripe price to subscribe to for this plan and interval, or null when none can be offered.
 * The published version's own Stripe price is used. Only the ORIGINAL version (1), which was created before prices were made in the portal,
 * may use the server's settings. A later version without a price, or a catalogue that cannot be read, gives null: never an older price.
 */
export async function resolvePriceId(plan: PlanKey, interval: Interval): Promise<string | null> {
  const db = (await loadPublished())[plan];
  if (db === "error") return null;
  if (db === "none") return priceIdFor(plan, interval);
  const own = interval === "annual" ? db.annual : db.monthly;
  if (own) return own;
  return db.version === 1 ? priceIdFor(plan, interval) : null;
}

/**
 * The one-time setup fee price for this plan, or null when none is due. The published version decides: a zero fee charges nothing (the
 * old shared setting is never used over it), a fee uses its own Stripe price. Throws when a fee is due but cannot be charged correctly
 * (no price, or the catalogue cannot be read): checkout must refuse rather than charge less, or something different, from what is shown.
 * The old shared setting applies only when the database has no published version at all.
 */
export async function resolveSetupPriceId(plan: PlanKey): Promise<string | null> {
  const db = (await loadPublished())[plan];
  if (db === "error") throw new Error("The setup fee could not be checked");
  if (db === "none") return setupFeePriceId();
  if (db.setup_fee_cents <= 0) return null;
  if (!db.setup) throw new Error("The setup fee has no price in the payment provider");
  return db.setup;
}

export type PriceLookup = { status: "known"; plan: string; version: number | null } | { status: "unknown" } | { status: "error" };

/**
 * Which of our plans a Stripe price belongs to, telling "not one of ours" apart from "could not check". A subscription event for a price we
 * do not know must never grant a plan, and a failed lookup must make Stripe retry rather than be treated as unknown.
 */
export async function lookupStripePrice(priceId: string): Promise<PriceLookup> {
  let failed = false;
  try {
    const { data, error } = await adminClient().rpc("plan_for_stripe_price", { p_price_id: priceId });
    if (error) failed = true;
    const d = data as { plan_key?: string; version?: number } | null;
    if (!error && d?.plan_key) return { status: "known", plan: d.plan_key, version: typeof d.version === "number" ? d.version : null };
  } catch { failed = true; }
  const fromSettings = planForPrice(priceId);
  if (fromSettings) return { status: "known", plan: fromSettings, version: null };
  return failed ? { status: "error" } : { status: "unknown" };
}

/** Our plan (and version, when the price was created in the portal) for a Stripe price, in any mode. */
export async function planForStripePrice(priceId: string): Promise<{ plan: string; version: number | null } | null> {
  const l = await lookupStripePrice(priceId);
  return l.status === "known" ? { plan: l.plan, version: l.version } : null;
}

/** Whether online purchase is available: keys present and every plan has a price for both intervals (from the portal or settings). */
export async function currentBillingMode(): Promise<BillingMode> {
  const env = serverEnv() as unknown as Record<string, unknown>;
  if (typeof env.STRIPE_SECRET_KEY !== "string" || !env.STRIPE_WEBHOOK_SECRET) return "enquiry";
  const all = await Promise.all(SELF_SERVICE_PLANS.flatMap((p) => INTERVALS.map((i) => resolvePriceId(p, i))));
  return billingModeWith(env, all.every(Boolean));
}
