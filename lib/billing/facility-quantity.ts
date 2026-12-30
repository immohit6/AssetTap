import "server-only";
import { createHash } from "node:crypto";
import { withBillingLock } from "@/lib/billing/lock";
import { StripeError, updateSubscriptionQuantity } from "@/lib/billing/stripe";
import { serverEnv } from "@/lib/env";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

export type QuantityOutcome = "updated" | "unchanged" | "not_billed" | "busy" | "failed";

/**
 * Makes the Stripe subscription charge for the organisation's current number of facilities. Called after a facility is added or archived,
 * and by the daily job for everyone (so a missed call is caught within a day). Never throws: a failure is logged and retried by the daily job.
 * Runs under the customer's billing lock, so it never races a plan change or checkout.
 */
export async function syncFacilityQuantity(orgId: string): Promise<QuantityOutcome> {
  if (!serverEnv().STRIPE_SECRET_KEY) return "not_billed";
  try {
    const r = await withBillingLock(orgId, async (): Promise<QuantityOutcome> => {
      const { data, error } = await adminClient().rpc("billing_quantity_target", { p_org: orgId });
      if (error) { logServerError("billing_quantity_target_failed", error); return "failed"; }
      const t = data as { subscription: string; quantity: number } | null;
      if (!t) return "not_billed";
      // The minute is part of the key: going from 2 to 3, back to 2 and to 3 again within a day must not be answered from Stripe's cache.
      const idempotencyKey = createHash("sha256").update(`quantity|${orgId}|${t.subscription}|${t.quantity}|${Math.floor(Date.now() / 60_000)}`).digest("hex").slice(0, 48);
      const done = await updateSubscriptionQuantity({ subscriptionId: t.subscription, orgId, quantity: t.quantity, idempotencyKey });
      return done.changed ? "updated" : "unchanged";
    });
    return r.busy ? "busy" : r.value;
  } catch (e) {
    logServerError("billing_quantity_sync_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    return "failed";
  }
}

/** The daily job's step: every paying organisation, one at a time. */
export async function syncAllFacilityQuantities(): Promise<Record<QuantityOutcome, number>> {
  const counts: Record<QuantityOutcome, number> = { updated: 0, unchanged: 0, not_billed: 0, busy: 0, failed: 0 };
  const { data, error } = await adminClient().rpc("billing_quantity_orgs");
  if (error) throw error;
  for (const org of (Array.isArray(data) ? data : []) as string[]) counts[await syncFacilityQuantity(org)]++;
  return counts;
}
