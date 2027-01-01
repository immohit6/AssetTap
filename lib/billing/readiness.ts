import "server-only";
import { serverEnv } from "@/lib/env";
import { INTERVALS, PRICE_ENV, PRICE_ENV_LEGACY, SELF_SERVICE_PLANS, type Interval, type PlanKey } from "@/lib/billing/plans";

/** enquiry: online purchase is off. test: Stripe test mode works end to end (never a real charge). live: only once the owner approves. */
export type BillingMode = "enquiry" | "test" | "live";

/** Server-resolved Stripe price for a plan and interval, or null. The browser never supplies one. */
export function priceIdFor(plan: PlanKey, interval: Interval, env: Record<string, unknown> = serverEnv() as unknown as Record<string, unknown>): string | null {
  const current = env[PRICE_ENV[plan][interval]];
  if (typeof current === "string" && current.length > 0) return current;
  const legacy = env[PRICE_ENV_LEGACY[plan][interval]];   // the earlier setting name
  return typeof legacy === "string" && legacy.length > 0 ? legacy : null;
}

/** Our plan for one of our configured Stripe prices (any interval), or null for a price we did not configure. */
export function planForPrice(priceId: string, env: Record<string, unknown> = serverEnv() as unknown as Record<string, unknown>): PlanKey | null {
  for (const plan of SELF_SERVICE_PLANS) for (const interval of INTERVALS) if (priceIdFor(plan, interval, env) === priceId) return plan;
  return null;
}

/** The one-time setup fee price, when the owner has set one. Never from the browser. */
export function setupFeePriceId(env: Record<string, unknown> = serverEnv() as unknown as Record<string, unknown>): string | null {
  const v = env.STRIPE_PRICE_SETUP_FEE;
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** The mode, given whether every plan has a price for both intervals (from settings, or from the database; see pricing.ts). */
export function billingModeWith(env: Record<string, unknown>, allPricesReady: boolean): BillingMode {
  const key = env.STRIPE_SECRET_KEY;
  if (typeof key !== "string" || !env.STRIPE_WEBHOOK_SECRET) return "enquiry";
  if (!allPricesReady) return "enquiry";
  if (key.startsWith("sk_test_")) return "test";
  if (key.startsWith("sk_live_") && env.STRIPE_ALLOW_LIVE === true) return "live";
  return "enquiry";   // a live key without the owner's approval, or an unrecognised key, never switches purchase on
}

/** Settings-only mode (the original rule). Pages use `currentBillingMode()` in pricing.ts, which also counts prices made in the portal. */
export function billingMode(env: Record<string, unknown> = serverEnv() as unknown as Record<string, unknown>): BillingMode {
  const allPrices = SELF_SERVICE_PLANS.every((plan) => INTERVALS.every((interval) => priceIdFor(plan, interval, env)));
  return billingModeWith(env, allPrices);
}
