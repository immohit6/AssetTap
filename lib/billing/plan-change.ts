import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import { INTERVALS, SELF_SERVICE_PLANS, type Interval, type PlanKey } from "@/lib/billing/plans";
import { currentBillingMode, resolvePriceId } from "@/lib/billing/pricing";
import { StripeError, updateSubscriptionPlan } from "@/lib/billing/stripe";
import { sendOwnerNoticesNow } from "@/lib/notifications/owner-notices";

export type PlanChangeResult = { ok: true } | { ok: false; code: "invalid" | "unavailable" | "refused" | "provider_error" | "server_error"; message?: string };

const isPlan = (v: unknown): v is PlanKey => typeof v === "string" && (SELF_SERVICE_PLANS as readonly string[]).includes(v);
const isInterval = (v: unknown): v is Interval => typeof v === "string" && (INTERVALS as readonly string[]).includes(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Messages the database writes for people (our own `raise exception` texts); anything else is replaced by a generic one. */
const FRIENDLY = [/why you are moving/i, /allows \d+/i, /already your plan/i, /active subscription/i, /your own facilities/i, /Unknown plan/i, /expired/i];

/**
 * An in-app plan change, in three steps:
 *  1. the database records the manager's choice (and checks their permission, the keep-list and the reason);
 *  2. Stripe (test mode unless the owner approved live) moves the subscription to the new price, with proration. An upgrade is invoiced
 *     and paid at once, and Stripe refuses it if the payment fails, so nothing is unlocked unpaid; a downgrade is credited on the next invoice;
 *  3. the database applies the change at once: allowances enforced, history recorded, owner e-mail queued and sent.
 * If step 2 fails nothing changes here. If the server stops after step 2, Stripe's own confirmation applies the change with the
 * manager's choice (the request is matched), so the result is the same.
 */
export async function changePlan(supabase: SupabaseClient, orgId: string, plan: unknown, interval: unknown, keep: string[], reason: string | null): Promise<PlanChangeResult> {
  if (!isPlan(plan) || !isInterval(interval) || !UUID.test(orgId) || keep.some((k) => !UUID.test(k)) || keep.length > 5000) return { ok: false, code: "invalid" };
  const mode = await currentBillingMode();
  if (mode === "enquiry") return { ok: false, code: "unavailable" };
  const priceId = await resolvePriceId(plan, interval);
  if (!priceId) return { ok: false, code: "unavailable" };

  const { data: requestId, error } = await supabase.rpc("plan_change_request", { p_org: orgId, p_plan: plan, p_interval: interval, p_keep: keep, p_reason: reason });
  if (error || typeof requestId !== "string") {
    const msg = error?.message ?? "";
    return { ok: false, code: "refused", message: FRIENDLY.some((r) => r.test(msg)) ? msg : undefined };
  }
  // An upgrade is charged now (and refused if the payment fails); a downgrade or same-level change is settled on the next invoice.
  const { data: pv, error: pvError } = await supabase.rpc("plan_change_preview", { p_org: orgId, p_plan: plan, p_interval: interval });
  const direction = (pv as { direction?: unknown } | null)?.direction;
  if (pvError || (direction !== "upgrade" && direction !== "downgrade" && direction !== "change")) return { ok: false, code: "server_error" };
  const admin = adminClient();
  const { data: info, error: infoError } = await admin.rpc("plan_change_request_info", { p_request: requestId });
  const i = info as { org_id: string; subscription: string | null; quantity: number; open: boolean } | null;
  if (infoError || !i || !i.subscription || !i.open || i.org_id !== orgId) return { ok: false, code: "server_error" };
  try {
    await updateSubscriptionPlan({
      subscriptionId: i.subscription, priceId, planKey: plan, interval, quantity: Math.max(1, i.quantity), orgId,
      idempotencyKey: createHash("sha256").update(`plan-change|${requestId}`).digest("hex").slice(0, 48),
      chargeNow: direction === "upgrade",
    });
  } catch (e) {
    logServerError("plan_change_provider_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    return { ok: false, code: "provider_error" };
  }
  const { error: applyError } = await admin.rpc("plan_change_apply", { p_request: requestId });
  if (applyError) {
    // Stripe has the new plan; its own confirmation (the webhook) will apply it here with the manager's choice.
    logServerError("plan_change_apply_failed", applyError);
  }
  await sendOwnerNoticesNow();
  return { ok: true };
}
