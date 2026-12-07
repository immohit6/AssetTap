import { NextResponse } from "next/server";
import { currentBillingMode } from "@/lib/billing/pricing";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Public, read-only catalogue for the website. Prices are integer AUD cents, ex GST. No secrets, no tenant data.
 * `mode` says whether the Buy buttons may be shown: enquiry (no), test (staging only, label it clearly), live (only once approved).
 */
export async function GET() {
  const { data, error } = await adminClient().rpc("get_plan_catalogue");
  if (error || !data) {
    logServerError("plan_catalogue_failed", error);
    return NextResponse.json({ ok: false, mode: "enquiry", error: { code: "catalogue_unavailable", message: "Plans are not available right now." } }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const c = data as { grace_days: number; plans: { version: number }[] };
  return NextResponse.json({
    ok: true, currency: "AUD", tax: "exclusive", mode: await currentBillingMode(),
    catalogue_version: Math.max(...c.plans.map((p) => p.version)),
    trial_days: 0 /* no free trials (D-051); field kept for the website contract */, grace_days: c.grace_days, trial_requires_card: false,
    signup_path: "/signup?plan={key}&interval={monthly|annual}", plans: c.plans,
  }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } });
}
