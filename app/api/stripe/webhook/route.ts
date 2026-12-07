import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import { parseEnvelope, subscriptionPriceId, toBillingNotice, toBillingPayment, toBillingUpdate, toPromotionRedemption } from "@/lib/billing/events";
import { verifyStripeSignature } from "@/lib/billing/webhook";
import { planForStripePrice } from "@/lib/billing/pricing";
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
  const known = priceId ? await planForStripePrice(priceId) : null;
  const update = toBillingUpdate(env.data, (id) => (id === priceId ? known?.plan ?? null : null));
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
  });
  if (error) { logServerError("stripe_webhook_apply_failed", error); return NextResponse.json({ ok: false }, { status: 500 }); } // Stripe will retry
  // Remember which price version the subscription is on, so it stays on it when the plan's price later changes (grandfathering).
  if (data === "applied" && priceId && known?.version != null) {
    const { error: stampError } = await adminClient().rpc("stamp_plan_version", { p_org: update.orgId, p_price_id: priceId });
    if (stampError) logServerError("stripe_webhook_stamp_failed", stampError);   // not worth failing the webhook: the plan itself is applied
  }
  await sendOwnerNoticesNow();   // a plan change e-mails the AssetTap owner straight away (never fails the webhook)
  return NextResponse.json({ ok: true, outcome: data });
}
