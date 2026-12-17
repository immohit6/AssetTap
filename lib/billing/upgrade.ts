import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getManagerContext } from "@/lib/auth";
import { INTERVALS, SELF_SERVICE_PLANS, type Interval, type PlanKey } from "@/lib/billing/plans";
import { currentBillingMode, resolvePriceId } from "@/lib/billing/pricing";
import { previewPlanChange, StripeError, type PlanChangeQuote } from "@/lib/billing/stripe";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

/**
 * Backend for the "upgrade" prompts. The pages decide how it looks; everything here is decided on the server:
 *  - what this facility's plan leaves locked and what unlocks it (database function `upgrade_options`);
 *  - what an upgrade costs today (Stripe's own proration, never our arithmetic);
 *  - asking the people who manage the plan, when the person looking cannot change it themselves.
 * Prompts never appear on staff or kiosk screens (those are not manager pages) and never touch collecting or returning.
 */

const unlockedBy = z.object({ plan: z.string(), name: z.string(), monthly_cents: z.number().int(), annual_cents: z.number().int() });
const optionsSchema = z.object({
  current: z.object({ plan: z.string(), name: z.string() }),
  next_plan: unlockedBy.nullable(),
  can_upgrade: z.boolean(),
  /** True when payment is overdue or the account is suspended: show "fix your payment", not an upsell. */
  restricted: z.boolean(),
  locked_features: z.array(z.object({ key: z.string(), name: z.string(), description: z.string(), unlocked_by: unlockedBy })),
  usage: z.object({ limit: z.number().int().nullable(), active: z.number().int(), paused: z.number().int(), near_limit: z.boolean(), at_limit: z.boolean() }),
  /** Feature keys (and "limit") this person has already asked about in the last 7 days. */
  requested: z.array(z.string()),
});
export type UpgradeOptions = z.infer<typeof optionsSchema>;

/** Null when it cannot be read: a prompt is optional, so a failure here must never break a page. */
export async function getUpgradeOptions(supabase: SupabaseClient, facilityId: string): Promise<UpgradeOptions | null> {
  const { data, error } = await supabase.rpc("upgrade_options", { p_facility: facilityId });
  if (error) return null;
  const parsed = optionsSchema.safeParse(data);
  if (!parsed.success) { logServerError("upgrade_options_shape", { code: "bad_shape", message: "upgrade_options did not match the contract" }); return null; }
  return parsed.data;
}

/** The same, for the manager looking at the page right now. Shared by the sidebar and the page within one request (one database call). */
export const currentUpgradeOptions = cache(async (): Promise<UpgradeOptions | null> => {
  const { supabase, facility } = await getManagerContext();
  return getUpgradeOptions(supabase, facility.id);
});

export type UpgradeRequestStatus = "recorded" | "already_requested" | "rate_limited" | "can_upgrade" | "not_needed" | "error";

/** `feature` is a feature key from `locked_features`, or null for "a higher item limit". */
export async function requestUpgrade(supabase: SupabaseClient, facilityId: string, feature: string | null): Promise<UpgradeRequestStatus> {
  if (feature !== null && !/^[a-z][a-z0-9_]{1,40}$/.test(feature)) return "error";
  const { data, error } = await supabase.rpc("upgrade_request_create", { p_facility: facilityId, p_feature: feature });
  const status = (data as { status?: unknown } | null)?.status;
  if (error || typeof status !== "string") return "error";
  return (["recorded", "already_requested", "rate_limited", "can_upgrade", "not_needed"] as const).find((s) => s === status) ?? "error";
}

export interface UpgradeRequestRow { id: string; facility: string; kind: "feature" | "limit"; feature: string | null; requested_by: string | null; created_at: string }

/** For people who can change the plan: requests from the last 30 days (newest first, at most 50). Empty when they cannot see them. */
export async function listUpgradeRequests(supabase: SupabaseClient, orgId: string): Promise<UpgradeRequestRow[]> {
  const { data, error } = await supabase.rpc("upgrade_requests_list", { p_org: orgId });
  return error || !Array.isArray(data) ? [] : (data as UpgradeRequestRow[]);
}

export type UpgradeQuoteResult =
  | { ok: true; quote: PlanChangeQuote; newPriceCents: number; quantity: number }
  | { ok: false; code: "invalid" | "unavailable" | "refused" | "not_an_upgrade" | "no_subscription" | "provider_error" };

/**
 * "Pay $X today for the days left, then $Y from <date>": what Stripe would invoice right now for an upgrade. Read-only: nothing is created
 * or charged. The caller must hold the billing permission (checked by the database); the amounts come from Stripe, not from us.
 */
export async function quoteUpgrade(supabase: SupabaseClient, orgId: string, plan: unknown, interval: unknown): Promise<UpgradeQuoteResult> {
  if (typeof plan !== "string" || !(SELF_SERVICE_PLANS as readonly string[]).includes(plan) || typeof interval !== "string" || !(INTERVALS as readonly string[]).includes(interval)) return { ok: false, code: "invalid" };
  if ((await currentBillingMode()) === "enquiry") return { ok: false, code: "unavailable" };
  const priceId = await resolvePriceId(plan as PlanKey, interval as Interval);
  if (!priceId) return { ok: false, code: "unavailable" };
  const { data: pv, error } = await supabase.rpc("plan_change_preview", { p_org: orgId, p_plan: plan, p_interval: interval });
  const p = pv as { direction?: string; new?: { price_cents?: number } } | null;
  if (error || !p) return { ok: false, code: "refused" };
  if (p.direction !== "upgrade") return { ok: false, code: "not_an_upgrade" };
  const { data: info } = await adminClient().rpc("upgrade_quote_info", { p_org: orgId });
  const i = info as { subscription: string | null; status: string; quantity: number } | null;
  if (!i?.subscription || i.status !== "active") return { ok: false, code: "no_subscription" };
  try {
    const quote = await previewPlanChange({ subscriptionId: i.subscription, priceId, quantity: Math.max(1, i.quantity), orgId });
    return { ok: true, quote, newPriceCents: Number(p.new?.price_cents ?? 0), quantity: Math.max(1, i.quantity) };
  } catch (e) {
    logServerError("upgrade_quote_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    return { ok: false, code: "provider_error" };
  }
}
