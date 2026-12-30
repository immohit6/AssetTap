import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import { parseEnvelope, subscriptionPriceId, toBillingNotice, toBillingPayment, toBillingUpdate, toPromotionRedemption } from "@/lib/billing/events";
import { verifyStripeSignature } from "@/lib/billing/webhook";
import { lookupStripePrice } from "@/lib/billing/pricing";
import { cancelExtraSubscription } from "@/lib/billing/stripe";
import { sendOwnerNoticesNow } from "@/lib/notifications/owner-notices";

export const dynamic = "force-dynamic";
const MAX_BODY = 512 * 1024;

/**
 * Stripe calls this when a subscription changes. With no signing secret configured it does not exist (404), like the job route.
 * Order matters: size check, then signature on the RAW body, then parse. Test-mode only for now: live events are refused.
 */
export async function POST(request: NextRequest) {
  const secret = serverEnv().STRIPE_WEBHOOK_SECRET;
  if (!secret) return new NextResponse("Not found", { status: 404 });
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) return NextResponse.json({ ok: false }, { status: 413 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return NextResponse.json({ ok: false }, { status: 413 });
  const sig = verifyStripeSignature(raw, request.headers.get("stripe-signature"), secret);
  if (!sig.ok) return NextResponse.json({ ok: false }, { status: 400 });
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  const env = parseEnvelope(json);
  if (!env.success) return NextResponse.json({ ok: false }, { status: 400 });
  if (env.data.livemode && !serverEnv().STRIPE_ALLOW_LIVE) return NextResponse.json({ ok: false, note: "Live events are not enabled." }, { status: 400 });
  // Which of our plans the price belongs to: prices made in the operator portal first, then the original settings.
  const priceId = subscriptionPriceId(env.data);
  const lookup = priceId ? await lookupStripePrice(priceId) : null;
  if (lookup?.status === "error") { logServerError("stripe_webhook_price_lookup_failed", { code: "lookup_failed" }); return NextResponse.json({ ok: false }, { status: 500 }); }   // Stripe will retry; nothing is recorded
  const known = lookup?.status === "known" ? { plan: lookup.plan, version: lookup.version } : null;
  const update = toBillingUpdate(env.data, (id) => (id === priceId ? known?.plan ?? null : null));
  if (update && lookup?.status === "unknown") {
    // A subscription on a price AssetTap did not create (or does not know) never grants or changes a plan. It is kept for the operator to look at.
    logServerError("stripe_webhook_unknown_price", { code: "unknown_price" });
    const { error: unknownError } = await adminClient().rpc("record_billing_notice", { p_event_id: update.eventId, p_type: `unknown_price:${update.type}`, p_org: update.orgId });
    if (unknownError) { logServerError("stripe_webhook_notice_failed", unknownError); return NextResponse.json({ ok: false }, { status: 500 }); }
    return NextResponse.json({ ok: true, ignored: true, reason: "unknown_price" });
  }
  if (!update) {
    // Failed payments, refunds, disputes and completed checkouts are recorded for the operator; they never unlock anything.
    const notice = toBillingNotice(env.data);
    if (!notice) return NextResponse.json({ ok: true, ignored: true });
    // A paid checkout that used one of our promotions counts as a use. Idempotent, so a retried event never counts twice; a failure makes Stripe retry.
    const redemption = toPromotionRedemption(env.data);
    if (redemption) {
      const { error: redeemError } = await adminClient().rpc("record_promotion_redemption", { p_promotion: redemption.promotionId, p_org: redemption.orgId, p_session: redemption.sessionId });
      if (redeemError) {
        logServerError("stripe_webhook_redemption_failed", redeemError);
        // A refusal written by the database itself (unknown promotion, another customer's offer) will never succeed on retry; anything else might.
        if (redeemError.code !== "P0001") return NextResponse.json({ ok: false }, { status: 500 });
      }
    }
    // A paid invoice, a failed payment or a refund goes in the money record for the revenue view. Idempotent; a database failure makes Stripe retry.
    const payment = toBillingPayment(env.data);
    if (payment) {
      const { error: payError } = await adminClient().rpc("record_billing_payment", {
        p_event_id: payment.eventId, p_kind: payment.kind, p_org: payment.orgId, p_customer: payment.customer, p_amount: payment.amountCents,
        p_currency: payment.currency, p_ref: payment.ref, p_livemode: payment.livemode, p_occurred: payment.occurredAt.toISOString(),
      });
      if (payError) {
        logServerError("stripe_webhook_payment_failed", payError);
        if (payError.code !== "P0001") return NextResponse.json({ ok: false }, { status: 500 });
      }
    }
    const { data, error } = await adminClient().rpc("record_billing_notice", { p_event_id: notice.eventId, p_type: notice.type, p_org: notice.orgId });
    if (error) { logServerError("stripe_webhook_notice_failed", error); return NextResponse.json({ ok: false }, { status: 500 }); }
    return NextResponse.json({ ok: true, outcome: data });
  }
  const { data, error } = await adminClient().rpc("apply_billing_event", {
    p_event_id: update.eventId, p_type: update.type, p_org: update.orgId, p_plan: update.planKey, p_status: update.status,
    p_interval: update.interval, p_customer: update.customer, p_subscription: update.subscription,
    p_period_end: update.periodEnd?.toISOString() ?? null, p_event_created: update.createdAt.toISOString(),
    p_price_id: priceId,   // the price version is recorded in the same database transaction as the plan itself
  });
  if (error) { logServerError("stripe_webhook_apply_failed", error); return NextResponse.json({ ok: false }, { status: 500 }); } // Stripe will retry
  // A cancellation scheduled in the portal (or one taken back) is shown on the billing page. Checked against the current subscription and event order.
  const { error: cancelError } = await adminClient().rpc("record_billing_cancel_at", {
    p_org: update.orgId, p_subscription: update.subscription, p_cancel_at: update.cancelAt?.toISOString() ?? null, p_event_created: update.createdAt.toISOString(),
  });
  if (cancelError) { logServerError("stripe_webhook_cancel_at_failed", cancelError); return NextResponse.json({ ok: false }, { status: 500 }); }   // Stripe retries; the replay is idempotent
  // A second paid subscription for the same customer (two tabs, or a delayed confirmation) is cancelled. A replay of that event retries the
  // cancellation, because the first attempt may have failed after the event was recorded. Cancelling twice is harmless.
  let outcome: unknown = data;
  if (data === "duplicate") {
    const { data: stored } = await adminClient().rpc("billing_event_outcome", { p_event_id: update.eventId });
    if (stored === "duplicate_subscription") outcome = "duplicate_subscription";
  }
  if (outcome === "duplicate_subscription" && update.subscription) {
    try {
      const { data: current } = await adminClient().rpc("billing_current_subscription", { p_org: update.orgId });
      const done = await cancelExtraSubscription(update.subscription, update.orgId, typeof current === "string" ? current : null);
      logServerError("stripe_webhook_extra_subscription", { code: done });   // an operator reviews any refund
    } catch (e) {
      logServerError("stripe_webhook_extra_subscription_failed", e);
      return NextResponse.json({ ok: false }, { status: 500 });   // Stripe will retry the event, which retries the cancellation
    }
  }
  await sendOwnerNoticesNow();   // a plan change e-mails the AssetTap owner straight away (never fails the webhook)
  return NextResponse.json({ ok: true, outcome: data });
}
