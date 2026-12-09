import { NextResponse } from "next/server";
import { currentBillingMode, resolvePriceId, resolveSetupPriceId } from "@/lib/billing/pricing";
import type { PlanKey } from "@/lib/billing/plans";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Public, read-only catalogue for the website. Prices are integer AUD cents, ex GST. No secrets, no tenant data.
 * `mode` says whether the Buy buttons may be shown: enquiry (no), test (staging only, label it clearly), live (only once approved).
 */
export async function GET() {
  // A scheduled price change whose day has come is applied now, so a published price never waits for the daily job. Idempotent and cheap.
  try { await adminClient().rpc("plan_versions_activate_due"); } catch { /* the catalogue below is still correct for what is published */ }
  const { data, error } = await adminClient().rpc("get_plan_catalogue");
  if (error || !data) {
    logServerError("plan_catalogue_failed", error);
    return NextResponse.json({ ok: false, mode: "enquiry", error: { code: "catalogue_unavailable", message: "Plans are not available right now." } }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const c = data as { grace_days: number; plans: { key: string; version: number; setup_fee_cents: number }[] };
  const mode = await currentBillingMode();
  // Online checkout can start for a plan only when its published version has its Stripe prices (monthly, annual, and the setup fee when there is one).
  const plans = await Promise.all(c.plans.map(async (p) => {
    const key = p.key as PlanKey;
    const [monthly, annual, setup] = await Promise.all([resolvePriceId(key, "monthly"), resolvePriceId(key, "annual"), resolveSetupPriceId(key)]);
    return { ...p, billing_available: mode !== "enquiry" && Boolean(monthly && annual) && (p.setup_fee_cents === 0 || Boolean(setup)) };
  }));
  return NextResponse.json({
    ok: true, currency: "AUD", tax: "exclusive", mode,
    catalogue_version: Math.max(...c.plans.map((p) => p.version)),
    trial_days: 0 /* no free trials (D-051); field kept for the website contract */, grace_days: c.grace_days, trial_requires_card: false,
    signup_path: "/signup?plan={key}&interval={monthly|annual}", plans,
  }, {
    // At most about ten seconds between a price being published and every visitor seeing it (see docs/CATALOGUE_CONTRACT.md). Never longer.
    headers: { "Cache-Control": "public, max-age=0, s-maxage=10, stale-while-revalidate=0" },
  });
}
