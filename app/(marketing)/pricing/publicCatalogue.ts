import { z } from "zod";

// Public transport contract only; no prices or entitlements are defined here.
const keySchema = z.enum(["starter", "professional", "business"]);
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
  tax_treatment: taxSchema,
  active_assets_per_facility: z.number().int().positive(),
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
  plans: z.array(planSchema).length(3),
}).refine(c => new Set(c.plans.map(p => p.key)).size === 3 && c.plans.every(p => p.tax_treatment === c.tax), {
  message: "Incomplete or inconsistent public catalogue",
});

export type PublicCatalogue = z.infer<typeof catalogueSchema>;
export type PublicPlan = PublicCatalogue["plans"][number];
export type BillingInterval = "monthly" | "annual";

export function parsePublicCatalogue(value: unknown): PublicCatalogue | null {
  const parsed = catalogueSchema.safeParse(value);
  if (!parsed.success) return null;
  const order = ["starter", "professional", "business"];
  return { ...parsed.data, plans: [...parsed.data.plans].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)) };
}

// Never follow a URL supplied by the API. Only validated plan keys and intervals
// are hints for the existing same-origin signup route.
export function signupHref(key: PublicPlan["key"], interval: BillingInterval): string {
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
