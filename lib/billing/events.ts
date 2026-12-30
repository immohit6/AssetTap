import { z } from "zod";

/** Billing state kept in our database. Stripe's own words are translated here, in one place. */
export type BillingStatus = "none" | "incomplete" | "trialing" | "active" | "past_due" | "cancelled" | "suspended";

const eventSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(100),
  created: z.number().int().nonnegative(),
  livemode: z.boolean(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});
export type StripeEventEnvelope = z.infer<typeof eventSchema>;
export const parseEnvelope = (json: unknown) => eventSchema.safeParse(json);

const subscriptionSchema = z.object({
  id: z.string().max(200),
  customer: z.string().max(200).nullish(),
  status: z.string(),
  current_period_end: z.number().int().nonnegative().nullish(),
  /** A cancellation scheduled in the customer portal: either "at period end" or a set time. */
  cancel_at_period_end: z.boolean().nullish(),
  cancel_at: z.number().int().nonnegative().nullish(),
  metadata: z.record(z.string(), z.string()).nullish(),
  items: z.object({ data: z.array(z.object({
    price: z.object({ id: z.string().max(200).nullish() }).nullish(),
    plan: z.object({ interval: z.string().nullish() }).nullish(),
    /** Since Stripe API version 2025-03-31 the billing period lives on each item, not on the subscription. */
    current_period_end: z.number().int().nonnegative().nullish(),
  })).max(10) }).nullish(),
});

/**
 * Stripe subscription status to ours. A first payment that has not gone through (`incomplete`, or `incomplete_expired` when it
 * never does) keeps the organisation waiting for payment: nothing is unlocked. AssetTap offers no trials, so `trialing` (a price
 * misconfigured with a trial) is also not paid access.
 */
export function mapStatus(stripe: string): BillingStatus | null {
  switch (stripe) {
    case "trialing": return "trialing";
    case "active": return "active";
    case "past_due":
    case "unpaid": return "past_due";
    case "incomplete":
    case "incomplete_expired": return "incomplete";
    case "canceled":
    case "paused": return "cancelled";
    default: return null;
  }
}

export interface BillingUpdate {
  eventId: string;
  type: string;
  orgId: string;
  planKey: string;
  status: BillingStatus;
  interval: "monthly" | "annual" | null;
  customer: string | null;
  subscription: string;
  periodEnd: Date | null;
  /** When a still-running subscription is due to end (a cancellation scheduled in the portal), or null when none is scheduled. */
  cancelAt: Date | null;
  createdAt: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLAN = /^[a-z][a-z0-9_]{1,30}$/;
const HANDLED = new Set(["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"]);

/** Payment notices we keep for the operator but that change no entitlement by themselves (the subscription events do that). */
const NOTICES = new Set(["invoice.payment_failed", "invoice.payment_succeeded", "charge.refunded", "charge.dispute.created", "checkout.session.completed", "checkout.session.expired"]);
export interface BillingNotice { eventId: string; type: string; orgId: string | null }

/** The organisation a notice belongs to, from metadata WE set (checkout session, or the subscription details on an invoice). */
export function toBillingNotice(event: StripeEventEnvelope): BillingNotice | null {
  if (!NOTICES.has(event.type)) return null;
  const o = event.data.object as Record<string, unknown>;
  const meta = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>).org_id : undefined);
  const candidates = [
    meta(o.metadata),
    o.client_reference_id,
    meta((o.subscription_details as Record<string, unknown> | undefined)?.metadata),
    meta(((o.parent as Record<string, unknown> | undefined)?.subscription_details as Record<string, unknown> | undefined)?.metadata),
  ];
  const found = candidates.find((c): c is string => typeof c === "string" && UUID.test(c));
  return { eventId: event.id, type: event.type, orgId: found ? found.toLowerCase() : null };
}

/**
 * Turns a Stripe event into the update we apply, or null when it is not one we act on (or lacks our own metadata).
 * The organisation comes from metadata WE attached when creating the subscription. The plan comes from the subscription's price
 * when that price is one of OUR configured prices (`planForPrice`), because a change made in Stripe's customer portal changes the
 * price but not our metadata; otherwise from our metadata. An unknown price is never guessed at.
 */
export function toBillingUpdate(event: StripeEventEnvelope, planForPrice?: (priceId: string) => string | null): BillingUpdate | null {
  if (!HANDLED.has(event.type)) return null;
  const sub = subscriptionSchema.safeParse(event.data.object);
  if (!sub.success) return null;
  const orgId = sub.data.metadata?.org_id;
  const priceId = sub.data.items?.data[0]?.price?.id;
  const planKey = (priceId && planForPrice?.(priceId)) || sub.data.metadata?.plan_key;
  if (!orgId || !UUID.test(orgId) || !planKey || !PLAN.test(planKey)) return null;
  const status = event.type === "customer.subscription.deleted" ? "cancelled" : mapStatus(sub.data.status);
  if (!status) return null;
  const stripeInterval = sub.data.items?.data[0]?.plan?.interval;
  return {
    eventId: event.id, type: event.type, orgId: orgId.toLowerCase(), planKey, status,
    interval: stripeInterval === "year" ? "annual" : stripeInterval === "month" ? "monthly" : null,
    customer: sub.data.customer ?? null, subscription: sub.data.id,
    periodEnd: periodEndOf(sub.data),
    cancelAt: status === "cancelled" ? null
      : sub.data.cancel_at ? new Date(sub.data.cancel_at * 1000)
      : sub.data.cancel_at_period_end ? periodEndOf(sub.data) : null,
    createdAt: new Date(event.created * 1000),
  };
}

/** When the paid period ends: the subscription's own field (older API versions), else its first item's (current versions). */
function periodEndOf(sub: z.infer<typeof subscriptionSchema>): Date | null {
  const seconds = sub.current_period_end ?? sub.items?.data[0]?.current_period_end ?? null;
  return seconds ? new Date(seconds * 1000) : null;
}

/** The Stripe price on a subscription event (first item), if the event has one. */
export function subscriptionPriceId(event: StripeEventEnvelope): string | null {
  const sub = subscriptionSchema.safeParse(event.data.object);
  return sub.success ? sub.data.items?.data[0]?.price?.id ?? null : null;
}

export interface PromotionRedemption { promotionId: string; orgId: string; sessionId: string }

/**
 * A completed, paid Checkout Session that used one of OUR promotions (we put its id in the session metadata). Anything else, including an
 * unpaid session or ids that are not ours, is null. The database re-checks the promotion and the organisation.
 */
export function toPromotionRedemption(event: StripeEventEnvelope): PromotionRedemption | null {
  if (event.type !== "checkout.session.completed") return null;
  const o = event.data.object as Record<string, unknown>;
  const meta = (o.metadata && typeof o.metadata === "object" ? o.metadata : {}) as Record<string, unknown>;
  const promotionId = meta.promotion_id, orgId = meta.org_id, sessionId = o.id;
  if (o.payment_status !== "paid" && o.payment_status !== "no_payment_required") return null;
  if (typeof promotionId !== "string" || !UUID.test(promotionId) || typeof orgId !== "string" || !UUID.test(orgId)) return null;
  if (typeof sessionId !== "string" || !/^cs_[A-Za-z0-9_]{4,200}$/.test(sessionId)) return null;
  return { promotionId: promotionId.toLowerCase(), orgId: orgId.toLowerCase(), sessionId };
}

export interface BillingPayment {
  eventId: string; kind: "payment" | "failed" | "refund"; orgId: string | null; customer: string | null;
  amountCents: number; currency: string; ref: string; livemode: boolean; occurredAt: Date;
}

/**
 * Money events worth keeping for the revenue view: a paid invoice, a failed payment, a refund. Amounts and ids are checked here; the
 * database decides whether the customer is ours (a refund names no organisation, so it is matched through the Stripe customer).
 * For a refund the amount is the TOTAL refunded so far on the charge, which is what Stripe reports; the database stores the new part.
 */
export function toBillingPayment(event: StripeEventEnvelope): BillingPayment | null {
  const o = event.data.object as Record<string, unknown>;
  const kind = event.type === "invoice.payment_succeeded" ? "payment" : event.type === "invoice.payment_failed" ? "failed" : event.type === "charge.refunded" ? "refund" : null;
  if (!kind) return null;
  const amount = kind === "payment" ? o.amount_paid : kind === "failed" ? o.amount_due : o.amount_refunded;
  const ref = o.id, currency = o.currency;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0 || amount > 100_000_000) return null;
  if (typeof currency !== "string" || !/^[a-z]{3}$/i.test(currency)) return null;
  if (typeof ref !== "string" || !/^(in|ch)_[A-Za-z0-9_]{4,200}$/.test(ref)) return null;
  const customer = typeof o.customer === "string" && o.customer.length <= 200 ? o.customer : null;
  const notice = toBillingNotice(event);
  return { eventId: event.id, kind, orgId: notice?.orgId ?? null, customer, amountCents: amount, currency: currency.toLowerCase(), ref, livemode: event.livemode, occurredAt: new Date(event.created * 1000) };
}
