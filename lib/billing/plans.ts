/** Plan choice rules shared by sign-up, onboarding, checkout and the public catalogue. No secrets here: safe for any code. */
export const SELF_SERVICE_PLANS = ["starter", "professional", "business"] as const;
export type PlanKey = (typeof SELF_SERVICE_PLANS)[number];
export const INTERVALS = ["monthly", "annual"] as const;
export type Interval = (typeof INTERVALS)[number];
export const DEFAULT_PLAN: PlanKey = "starter";
export const DEFAULT_INTERVAL: Interval = "monthly";
/** A plan choice made on the website stays valid for this long. */
export const INTENT_MAX_AGE_DAYS = 14;

export interface PlanIntent { plan: PlanKey; interval: Interval; at: string }

const isPlan = (v: unknown): v is PlanKey => typeof v === "string" && (SELF_SERVICE_PLANS as readonly string[]).includes(v);
const isInterval = (v: unknown): v is Interval => typeof v === "string" && (INTERVALS as readonly string[]).includes(v);

/**
 * Reads ?plan=&interval= from the website. Anything not on the allow-list is ignored (never an error, never echoed back).
 * An interval alone is meaningless, so a missing or bad plan discards the whole hint.
 */
export function parseIntentParams(plan: unknown, interval: unknown): { plan: PlanKey; interval: Interval } | null {
  const p = Array.isArray(plan) ? plan[0] : plan;
  const i = Array.isArray(interval) ? interval[0] : interval;
  if (!isPlan(p)) return null;
  return { plan: p, interval: isInterval(i) ? i : DEFAULT_INTERVAL };
}

/** Builds the value kept with the new account through e-mail verification. It is only a hint: the database re-validates it. */
export function makeIntent(choice: { plan: PlanKey; interval: Interval }, now: Date = new Date()): PlanIntent {
  return { plan: choice.plan, interval: choice.interval, at: now.toISOString() };
}

/** Reads the stored hint back. Tampered, malformed or expired values give the default trial. */
export function readIntent(stored: unknown, now: Date = new Date()): { plan: PlanKey; interval: Interval; fromIntent: boolean } {
  const fallback = { plan: DEFAULT_PLAN, interval: DEFAULT_INTERVAL, fromIntent: false };
  if (!stored || typeof stored !== "object") return fallback;
  const v = stored as Record<string, unknown>;
  if (!isPlan(v.plan) || !isInterval(v.interval) || typeof v.at !== "string") return fallback;
  const at = Date.parse(v.at);
  if (!Number.isFinite(at)) return fallback;
  const age = now.getTime() - at;
  if (age < -5 * 60_000 || age > INTENT_MAX_AGE_DAYS * 86_400_000) return fallback;
  return { plan: v.plan, interval: v.interval, fromIntent: true };
}

/**
 * The server settings that hold each plan's Stripe price id. They use the names customers see (Essential, Standard, Plus).
 * The internal plan keys (`starter`, `professional`, `business`) are unchanged: they are stored in the database and in links.
 */
export const PRICE_ENV: Record<PlanKey, Record<Interval, string>> = {
  starter: { monthly: "STRIPE_PRICE_ESSENTIAL_MONTHLY", annual: "STRIPE_PRICE_ESSENTIAL_ANNUAL" },
  professional: { monthly: "STRIPE_PRICE_STANDARD_MONTHLY", annual: "STRIPE_PRICE_STANDARD_ANNUAL" },
  business: { monthly: "STRIPE_PRICE_PLUS_MONTHLY", annual: "STRIPE_PRICE_PLUS_ANNUAL" },
};

/** The earlier setting names (internal plan keys). Still read, so a site configured the old way keeps working. The new name wins if both are set. */
export const PRICE_ENV_LEGACY: Record<PlanKey, Record<Interval, string>> = {
  starter: { monthly: "STRIPE_PRICE_STARTER_MONTHLY", annual: "STRIPE_PRICE_STARTER_ANNUAL" },
  professional: { monthly: "STRIPE_PRICE_PROFESSIONAL_MONTHLY", annual: "STRIPE_PRICE_PROFESSIONAL_ANNUAL" },
  business: { monthly: "STRIPE_PRICE_BUSINESS_MONTHLY", annual: "STRIPE_PRICE_BUSINESS_ANNUAL" },
};
