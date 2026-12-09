import { z } from "zod";
import { SELF_SERVICE_PLANS, type Interval } from "@/lib/billing/plans";

// Public transport contract only; no prices or entitlements are defined here.
const keySchema = z.enum(SELF_SERVICE_PLANS);
const taxSchema = z.enum(["exclusive", "inclusive"]);
const featureSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  release_status: z.enum(["enabled", "implemented", "roadmap"]),
});
const planSchema = z.object({
  key: keySchema,
  name: z.string().min(1),
  version: z.number().int().positive(),
  monthly_cents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER / 12),
  annual_cents: z.number().int().positive(),
  setup_fee_cents: z.number().int().nonnegative(),
  tax_treatment: taxSchema,
  active_assets_per_facility: z.number().int().positive().nullable(),
  staff: z.literal("unlimited"),
  features: z.array(featureSchema),
});
const catalogueSchema = z.object({
  ok: z.literal(true),
  currency: z.literal("AUD"),
  tax: taxSchema,
  mode: z.enum(["enquiry", "test", "live"]),
  catalogue_version: z.number().int().positive(),
  trial_days: z.number().int().nonnegative(), // always 0: no free trials (D-051); kept for contract compatibility
  grace_days: z.number().int().nonnegative(),
  trial_requires_card: z.literal(false),
  plans: z.array(planSchema).min(1),
}).refine(c => new Set(c.plans.map(p => p.key)).size === c.plans.length && c.plans.every(p => p.tax_treatment === c.tax), {
  message: "Inconsistent public catalogue",
});

export type PublicCatalogue = z.infer<typeof catalogueSchema>;
export type PublicPlan = PublicCatalogue["plans"][number];
export function parsePublicCatalogue(value: unknown): PublicCatalogue | null {
  const parsed = catalogueSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function findEquipmentPlan(plans: PublicCatalogue["plans"], count: number): PublicPlan | undefined {
  if (!Number.isSafeInteger(count) || count < 1) return undefined;
  let best: PublicPlan | undefined;
  for (const plan of plans) {
    const capacity = plan.active_assets_per_facility ?? Infinity;
    if (capacity >= count && (!best || capacity < (best.active_assets_per_facility ?? Infinity))) best = plan;
  }
  return best;
}

// Never follow a URL supplied by the API. Only validated plan keys and intervals
// are hints for the existing same-origin signup route.
export function signupHref(key: PublicPlan["key"], interval: Interval): string {
  return "/signup?" + new URLSearchParams({ plan: key, interval }).toString();
}

export async function requestPublicCatalogue(signal?: AbortSignal): Promise<PublicCatalogue | null> {
  try {
    const response = await fetch("/api/plans", {
      cache: "no-store", credentials: "omit", signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    return parsePublicCatalogue(await response.json());
  } catch {
    return null;
  }
}
