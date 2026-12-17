import "server-only";
import { currentBillingMode, resolvePriceId, resolveSetupPriceId } from "@/lib/billing/pricing";
import type { PlanKey } from "@/lib/billing/plans";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

/**
 * The public plan catalogue, built on the server. One function feeds both `GET /api/plans` and the pricing page,
 * so the page can arrive with the plans already in it instead of waiting for the browser to ask. Returns null when
 * the catalogue cannot be read (never a raw database error). No secrets, no tenant data. Prices are integer AUD cents, ex GST.
 */
export async function buildPublicCataloguePayload() {
  // A scheduled price change whose day has come is applied now, so a published price never waits for the daily job. Idempotent and cheap.
  try { await adminClient().rpc("plan_versions_activate_due"); } catch { /* the catalogue below is still correct for what is published */ }
  let data: unknown; let error: unknown;
  try { ({ data, error } = await adminClient().rpc("get_plan_catalogue")); } catch (e) { error = e; }
  if (error || !data) { logServerError("plan_catalogue_failed", error); return null; }
  const c = data as { grace_days: number; plans: { key: string; version: number; setup_fee_cents: number }[] };
  const mode = await currentBillingMode();
  // Online checkout can start for a plan only when its published version has its Stripe prices (monthly, annual, and the setup fee when there is one).
  const plans = await Promise.all(c.plans.map(async (p) => {
    const key = p.key as PlanKey;
    const [monthly, annual, setup] = await Promise.all([resolvePriceId(key, "monthly"), resolvePriceId(key, "annual"), resolveSetupPriceId(key).catch(() => null)]);
    return { ...p, billing_available: mode !== "enquiry" && Boolean(monthly && annual) && (p.setup_fee_cents === 0 || Boolean(setup)) };
  }));
  return {
    ok: true as const, currency: "AUD" as const, tax: "exclusive" as const, mode,
    catalogue_version: Math.max(...c.plans.map((p) => p.version)),
    trial_days: 0 /* no free trials (D-051); field kept for the website contract */, grace_days: c.grace_days, trial_requires_card: false,
    signup_path: "/signup?plan={key}&interval={monthly|annual}", plans,
  };
}
