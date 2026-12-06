import { z } from "zod";

/** Billing state kept in our database. Stripe's own words are translated here, in one place. */
export type BillingStatus = "none" | "trialing" | "active" | "past_due" | "cancelled" | "suspended";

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
  metadata: z.record(z.string(), z.string()).nullish(),
  items: z.object({ data: z.array(z.object({ plan: z.object({ interval: z.string().nullish() }).nullish() })).max(10) }).nullish(),
});

/** Stripe subscription status to ours. `incomplete` (first payment not yet made) changes nothing. */
export function mapStatus(stripe: string): BillingStatus | null {
  switch (stripe) {
    case "trialing": return "trialing";
    case "active": return "active";
    case "past_due":
    case "unpaid": return "past_due";
    case "canceled":
    case "incomplete_expired":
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
  createdAt: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLAN = /^[a-z][a-z0-9_]{1,30}$/;
const HANDLED = new Set(["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"]);

/**
 * Turns a Stripe event into the update we apply, or null when it is not one we act on (or lacks our own metadata).
 * The organisation and plan come from metadata WE attached when creating the subscription, never from a price id guess.
 */
export function toBillingUpdate(event: StripeEventEnvelope): BillingUpdate | null {
  if (!HANDLED.has(event.type)) return null;
  const sub = subscriptionSchema.safeParse(event.data.object);
  if (!sub.success) return null;
  const orgId = sub.data.metadata?.org_id;
  const planKey = sub.data.metadata?.plan_key;
  if (!orgId || !UUID.test(orgId) || !planKey || !PLAN.test(planKey)) return null;
  const status = event.type === "customer.subscription.deleted" ? "cancelled" : mapStatus(sub.data.status);
  if (!status) return null;
  const stripeInterval = sub.data.items?.data[0]?.plan?.interval;
  return {
    eventId: event.id, type: event.type, orgId: orgId.toLowerCase(), planKey, status,
    interval: stripeInterval === "year" ? "annual" : stripeInterval === "month" ? "monthly" : null,
    customer: sub.data.customer ?? null, subscription: sub.data.id,
    periodEnd: sub.data.current_period_end ? new Date(sub.data.current_period_end * 1000) : null,
    createdAt: new Date(event.created * 1000),
  };
}
