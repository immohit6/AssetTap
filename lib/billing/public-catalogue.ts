import { z } from "zod";

/**
 * The public plan catalogue contract: what `GET /api/plans` returns and what the website, checkout page and plan-change page may rely on.
 * The database decides everything in it (order, prices, limits, fees, which plans exist); the website only presents it.
 * Safe to import from browser code: no secrets, no server-only modules.
 *
 * Rules (also written in docs/CATALOGUE_CONTRACT.md):
 *  - Only public, published plans are listed. Drafts, scheduled versions, retired versions, private plans (pilot, enterprise) never appear.
 *  - Money is integer AUD cents. `tax` says whether prices exclude or include GST; every plan carries the same treatment.
 *  - `active_assets_per_facility` is a whole number, or null meaning UNLIMITED (`assets_unlimited` says the same in plain words).
 *  - `setup_fee_cents` is the one-time fee of the published version (0 = none).
 *  - Plans arrive already in display order (`display_order`); the website must keep that order and never re-sort by plan name.
 *  - Self-service plans are the three supported public plans (starter, professional, business). One to three of them may be listed, so a plan
 *    that is not ready is simply absent instead of breaking the whole page.
 */
export const PUBLIC_PLAN_KEYS = ["starter", "professional", "business"] as const;
export type PublicPlanKey = (typeof PUBLIC_PLAN_KEYS)[number];

const taxSchema = z.enum(["exclusive", "inclusive"]);
const featureSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  release_status: z.enum(["enabled", "implemented", "roadmap"]),
  category: z.string().optional(),
});
const planSchema = z.object({
  key: z.enum(PUBLIC_PLAN_KEYS),
  name: z.string().min(1),
  version: z.number().int().positive(),
  status: z.literal("published"),
  display_order: z.number().int(),
  effective_from: z.string().nullable().optional(),
  monthly_cents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER / 12),
  annual_cents: z.number().int().positive(),
  setup_fee_cents: z.number().int().nonnegative(),
  tax_treatment: taxSchema,
  active_assets_per_facility: z.number().int().positive().nullable(),
  assets_unlimited: z.boolean(),
  staff: z.literal("unlimited"),
  /** Whether online checkout can start for this plan right now (prices exist in Stripe for the current mode). Added by the API, not the database. */
  billing_available: z.boolean().optional(),
  features: z.array(featureSchema),
}).refine((p) => p.assets_unlimited === (p.active_assets_per_facility === null), { message: "Asset limit and unlimited flag disagree" });

const catalogueSchema = z.object({
  ok: z.literal(true),
  currency: z.literal("AUD"),
  tax: taxSchema,
  mode: z.enum(["enquiry", "test", "live"]),
  catalogue_version: z.number().int().positive(),
  trial_days: z.number().int().nonnegative(),          // always 0: no free trials (D-051); kept for contract compatibility
  grace_days: z.number().int().nonnegative(),
  trial_requires_card: z.literal(false),
  plans: z.array(planSchema).min(1).max(PUBLIC_PLAN_KEYS.length),
}).refine((c) => new Set(c.plans.map((p) => p.key)).size === c.plans.length, { message: "A plan is listed twice" })
  .refine((c) => c.plans.every((p) => p.tax_treatment === c.tax), { message: "Plans disagree about tax" });

export type PublicCatalogue = z.infer<typeof catalogueSchema>;
export type PublicPlan = PublicCatalogue["plans"][number];
export type BillingInterval = "monthly" | "annual";

/** Validates the API answer. Returns null for anything that does not meet the contract. Keeps the API's own order (never re-sorts by name). */
export function parsePublicCatalogue(value: unknown): PublicCatalogue | null {
  const parsed = catalogueSchema.safeParse(value);
  if (!parsed.success) return null;
  return { ...parsed.data, plans: [...parsed.data.plans].sort((a, b) => a.display_order - b.display_order) };
}

/** A person-friendly capacity line that handles unlimited, e.g. "Up to 30 active items per facility" or "Unlimited active items per facility". */
export function capacityLabel(plan: Pick<PublicPlan, "active_assets_per_facility">): string {
  return plan.active_assets_per_facility === null ? "Unlimited active items per facility" : `Up to ${plan.active_assets_per_facility} active items per facility`;
}

/** The smallest plan (by capacity, unlimited counting as largest) that fits `count` items, or null when none does. */
export function smallestPlanFor(plans: PublicPlan[], count: number): PublicPlan | null {
  let best: PublicPlan | null = null;
  const size = (p: PublicPlan) => p.active_assets_per_facility ?? Number.POSITIVE_INFINITY;
  for (const p of plans) if (size(p) >= count && (!best || size(p) < size(best))) best = p;
  return best;
}
