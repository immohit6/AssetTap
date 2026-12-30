import "server-only";
import { randomUUID } from "node:crypto";
import { serverEnv } from "@/lib/env";

/**
 * Minimal Stripe client over plain HTTPS (form-encoded, as Stripe documents). No SDK, so no new dependency.
 * Checkout and Customer Portal sessions, and a plan change on an existing subscription; card details never touch AssetTap.
 */
export class StripeError extends Error {
  constructor(public status: number, public code: string) { super(`Stripe ${status} ${code}`); }
}

function base(): string {
  const env = serverEnv();
  const custom = env.STRIPE_API_BASE;
  // A custom base is for local tests only and is honoured for test keys only.
  if (custom && env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) return custom.replace(/\/+$/, "");
  return "https://api.stripe.com";
}

async function post(path: string, body: Record<string, string>, idempotencyKey: string): Promise<Record<string, unknown>> {
  const env = serverEnv();
  if (!env.STRIPE_SECRET_KEY) throw new StripeError(503, "not_configured");
  const res = await fetch(`${base()}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": idempotencyKey },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = typeof (json.error as { code?: unknown } | undefined)?.code === "string" ? String((json.error as { code: string }).code) : "stripe_error";
    throw new StripeError(res.status, code.slice(0, 60));
  }
  return json;
}

async function get(path: string): Promise<Record<string, unknown>> {
  const env = serverEnv();
  if (!env.STRIPE_SECRET_KEY) throw new StripeError(503, "not_configured");
  const res = await fetch(`${base()}${path}`, { headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }, signal: AbortSignal.timeout(15_000) });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new StripeError(res.status, "stripe_error");
  return json;
}

async function del(path: string): Promise<Record<string, unknown>> {
  const env = serverEnv();
  if (!env.STRIPE_SECRET_KEY) throw new StripeError(503, "not_configured");
  const res = await fetch(`${base()}${path}`, { method: "DELETE", headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }, signal: AbortSignal.timeout(15_000) });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new StripeError(res.status, "stripe_error");
  return json;
}

/**
 * Cancels a SECOND subscription that the same customer ended up with (two tabs, or a delayed confirmation). Only ever a subscription whose own
 * metadata names this organisation, and only when it is not the one AssetTap treats as current. Safe to repeat: a subscription that is already
 * gone counts as done. Returns "cancelled" or "already_gone". Any refund of what it charged is an operator decision, not automatic.
 */
export async function cancelExtraSubscription(subscriptionId: string, orgId: string, keepSubscriptionId: string | null): Promise<"cancelled" | "already_gone"> {
  if (!/^sub_[A-Za-z0-9_]{4,200}$/.test(subscriptionId)) throw new StripeError(400, "bad_subscription");
  if (keepSubscriptionId && subscriptionId === keepSubscriptionId) throw new StripeError(409, "would_cancel_current");
  let current: Record<string, unknown>;
  try { current = await get(`/v1/subscriptions/${subscriptionId}`); }
  catch (e) { if (e instanceof StripeError && e.status === 404) return "already_gone"; throw e; }
  const meta = current.metadata as Record<string, unknown> | undefined;
  if (meta?.org_id !== orgId) throw new StripeError(409, "wrong_subscription");   // never cancel someone else's subscription
  if (current.status === "canceled") return "already_gone";
  try { await del(`/v1/subscriptions/${subscriptionId}`); }
  catch (e) { if (e instanceof StripeError && e.status === 404) return "already_gone"; throw e; }
  return "cancelled";
}

export interface PlanChangeInput {
  subscriptionId: string; priceId: string; planKey: string; interval: string; quantity: number; orgId: string; idempotencyKey: string;
  /**
   * An upgrade is charged now: Stripe invoices the prorated difference immediately and refuses the change if that payment fails,
   * so a bigger plan is never unlocked unpaid. Without it (a downgrade or a same-level change) the credit or charge goes on the next invoice.
   */
  chargeNow?: boolean;
}

/**
 * Moves an existing subscription to another price, and updates OUR metadata so later events name the right plan. Stripe works out
 * the proration (credit or charge) itself. Returns the subscription's status after the change.
 */
export async function updateSubscriptionPlan(i: PlanChangeInput): Promise<{ status: string }> {
  if (!/^sub_[A-Za-z0-9_]{4,200}$/.test(i.subscriptionId)) throw new StripeError(400, "bad_subscription");
  const current = await get(`/v1/subscriptions/${i.subscriptionId}`);
  const items = (current.items as { data?: { id?: unknown }[] } | undefined)?.data ?? [];
  const itemId = items[0]?.id;
  if (typeof itemId !== "string" || items.length !== 1) throw new StripeError(409, "unexpected_items");
  const meta = current.metadata as Record<string, unknown> | undefined;
  if (meta?.org_id !== i.orgId) throw new StripeError(409, "wrong_subscription");   // never change someone else's subscription
  const r = await post(`/v1/subscriptions/${i.subscriptionId}`, {
    "items[0][id]": itemId,
    "items[0][price]": i.priceId,
    "items[0][quantity]": String(i.quantity),
    proration_behavior: i.chargeNow ? "always_invoice" : "create_prorations",
    ...(i.chargeNow ? { payment_behavior: "error_if_incomplete" } : {}),
    "metadata[org_id]": i.orgId,
    "metadata[plan_key]": i.planKey,
    "metadata[interval]": i.interval,
  }, i.idempotencyKey);
  return { status: typeof r.status === "string" ? r.status : "unknown" };
}

/** What an upgrade would cost today. Cents, in the subscription's currency, as Stripe works it out; nothing is created or charged. */
export interface PlanChangeQuote { dueTodayCents: number; creditCents: number; chargeCents: number; currency: string; renewsAt: string | null }

type Line = { amount?: unknown; proration?: unknown; parent?: { subscription_item_details?: { proration?: unknown } | null } | null; period?: { end?: unknown } | null };

/** Reads Stripe's invoice preview. Throws (never guesses) if the amounts are not whole numbers. Handles both the older and newer line layouts. */
export function parsePlanChangeQuote(inv: Record<string, unknown>): PlanChangeQuote {
  const due = inv.amount_due;
  const lines = ((inv.lines as { data?: Line[] } | undefined)?.data ?? []);
  if (typeof due !== "number" || !Number.isSafeInteger(due) || due < 0 || typeof inv.currency !== "string") throw new StripeError(502, "bad_quote");
  let credit = 0, charge = 0, ends = 0;
  for (const l of lines) {
    if (typeof l.amount !== "number" || !Number.isSafeInteger(l.amount)) throw new StripeError(502, "bad_quote");
    if (l.proration === true || l.parent?.subscription_item_details?.proration === true) { if (l.amount < 0) credit += -l.amount; else charge += l.amount; }
    const end = l.period?.end;
    if (typeof end === "number" && end > ends) ends = end;
  }
  return { dueTodayCents: due, creditCents: credit, chargeCents: charge, currency: inv.currency.toUpperCase(), renewsAt: ends > 0 ? new Date(ends * 1000).toISOString() : null };
}

export async function previewPlanChange(i: { subscriptionId: string; priceId: string; quantity: number; orgId: string }): Promise<PlanChangeQuote> {
  if (!/^sub_[A-Za-z0-9_]{4,200}$/.test(i.subscriptionId)) throw new StripeError(400, "bad_subscription");
  const current = await get(`/v1/subscriptions/${i.subscriptionId}`);
  const items = (current.items as { data?: { id?: unknown }[] } | undefined)?.data ?? [];
  const itemId = items[0]?.id;
  if (typeof itemId !== "string" || items.length !== 1) throw new StripeError(409, "unexpected_items");
  if ((current.metadata as Record<string, unknown> | undefined)?.org_id !== i.orgId) throw new StripeError(409, "wrong_subscription");
  if (typeof current.customer !== "string") throw new StripeError(409, "no_customer");
  const inv = await post("/v1/invoices/create_preview", {
    customer: current.customer, subscription: i.subscriptionId,
    "subscription_details[items][0][id]": itemId, "subscription_details[items][0][price]": i.priceId, "subscription_details[items][0][quantity]": String(i.quantity),
    "subscription_details[proration_behavior]": "always_invoice",
  }, randomUUID());
  return parsePlanChangeQuote(inv);
}

export interface CheckoutInput {
  orgId: string; planKey: string; interval: string; priceId: string; quantity: number; customerId: string | null;
  /** One-time setup fee price, added only to a customer's first ever checkout (decided by the server and the database). */
  setupPriceId?: string | null;
  /** A promotion the database has already approved for this organisation and plan. Our eligibility rules decide; Stripe only applies it. */
  promotion?: { id: string; stripePromotionCodeId: string } | null;
  successUrl: string; cancelUrl: string; idempotencyKey: string;
}

export async function createCheckoutSession(i: CheckoutInput): Promise<{ id: string; url: string }> {
  const body: Record<string, string> = {
    mode: "subscription",
    "line_items[0][price]": i.priceId,
    "line_items[0][quantity]": String(i.quantity),
    client_reference_id: i.orgId,
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
    "metadata[org_id]": i.orgId,
    "subscription_data[metadata][org_id]": i.orgId,
    "subscription_data[metadata][plan_key]": i.planKey,
    "subscription_data[metadata][interval]": i.interval,
  };
  if (i.setupPriceId) {
    body["line_items[1][price]"] = i.setupPriceId;
    body["line_items[1][quantity]"] = "1";
  }
  if (i.promotion) {
    // No open code box at Stripe: it would let anyone use any code, bypassing the eligibility checks made in our database.
    body["discounts[0][promotion_code]"] = i.promotion.stripePromotionCodeId;
    body["metadata[promotion_id]"] = i.promotion.id;
    body["subscription_data[metadata][promotion_id]"] = i.promotion.id;
  }
  // GST (owner decision, 30 Dec 2026): prices are ex GST, and Stripe Tax adds 10% on top. Stripe needs the customer's address to work the tax
  // out, and a business can give its ABN so the invoice is a proper tax invoice. The subscription keeps automatic tax for every renewal.
  body["automatic_tax[enabled]"] = "true";
  body.billing_address_collection = "required";
  body["tax_id_collection[enabled]"] = "true";
  if (i.customerId) {
    body.customer = i.customerId;
    // A returning customer's address and business name are saved back to them, which Stripe requires for tax and ABN collection.
    body["customer_update[address]"] = "auto";
    body["customer_update[name]"] = "auto";
  }
  const r = await post("/v1/checkout/sessions", body, i.idempotencyKey);
  if (typeof r.id !== "string" || typeof r.url !== "string" || !r.url.startsWith("https://")) throw new StripeError(502, "bad_response");
  return { id: r.id, url: r.url };
}

/** Expires an open Checkout Session so an abandoned link can no longer be paid (prevents two subscriptions). Already-finished ones are fine. */
export async function expireCheckoutSession(id: string): Promise<void> {
  if (!/^cs_[A-Za-z0-9_]{4,200}$/.test(id)) return;
  try {
    await post(`/v1/checkout/sessions/${id}/expire`, {}, `expire-${id}`);
  } catch (e) {
    if (e instanceof StripeError && e.status < 500) return;   // already complete or expired: nothing to do
    throw e;
  }
}

export async function createPortalSession(customerId: string, returnUrl: string, idempotencyKey: string): Promise<{ url: string }> {
  const r = await post("/v1/billing_portal/sessions", { customer: customerId, return_url: returnUrl }, idempotencyKey);
  if (typeof r.url !== "string" || !r.url.startsWith("https://")) throw new StripeError(502, "bad_response");
  return { url: r.url };
}

export interface PriceInput {
  kind: "recurring" | "setup"; interval: "monthly" | "annual" | "once"; amountCents: number;
  planKey: string; version: number; displayName: string; productId: string; idempotencyKey: string;
}

const testKeyOnly = () => { if (!serverEnv().STRIPE_SECRET_KEY?.startsWith("sk_test_")) throw new StripeError(403, "test_mode_only"); };

/** Creates the Stripe Product that a plan's prices hang from (made once per plan and mode). Test-mode keys only. */
export async function createProduct(i: { planKey: string; kind: "plan" | "setup"; displayName: string; idempotencyKey: string }): Promise<{ id: string }> {
  testKeyOnly();
  const r = await post("/v1/products", {
    name: (i.kind === "setup" ? `AssetTap ${i.displayName} setup fee` : `AssetTap ${i.displayName}`).slice(0, 120),
    "metadata[plan_key]": i.planKey, "metadata[kind]": i.kind,
  }, i.idempotencyKey);
  if (typeof r.id !== "string" || !/^prod_[A-Za-z0-9_]{4,200}$/.test(r.id) || r.livemode !== false) throw new StripeError(502, "bad_response");
  return { id: r.id };
}

/**
 * Creates one Stripe Price (AUD, tax exclusive so GST is added on top) for a plan version. Prices are never edited in Stripe or here:
 * a change of amount is always a new version with new prices. Test-mode keys only; a live key is refused until the owner approves it.
 */
export async function createPrice(i: PriceInput): Promise<{ id: string; livemode: boolean }> {
  testKeyOnly();
  if (!/^prod_[A-Za-z0-9_]{4,200}$/.test(i.productId)) throw new StripeError(400, "bad_product");
  if (!Number.isInteger(i.amountCents) || i.amountCents < 1 || i.amountCents > 10_000_000) throw new StripeError(400, "bad_amount");
  const body: Record<string, string> = {
    currency: "aud",
    unit_amount: String(i.amountCents),
    tax_behavior: "exclusive",
    product: i.productId,
    nickname: `${i.displayName} v${i.version} ${i.kind === "setup" ? "setup fee" : i.interval}`.slice(0, 250),
    "metadata[plan_key]": i.planKey,
    "metadata[plan_version]": String(i.version),
    "metadata[kind]": i.kind,
  };
  if (i.kind === "recurring") body["recurring[interval]"] = i.interval === "annual" ? "year" : "month";
  const r = await post("/v1/prices", body, i.idempotencyKey);
  if (typeof r.id !== "string" || !/^price_[A-Za-z0-9_]{4,200}$/.test(r.id) || r.livemode !== false) throw new StripeError(502, "bad_response");
  return { id: r.id, livemode: false };
}

export interface CouponInput {
  name: string; kind: "percent" | "fixed"; percentOff: number | null; amountOffCents: number | null;
  duration: "once" | "repeating" | "forever"; durationMonths: number | null; productIds: string[] | null; promotionId: string; idempotencyKey: string;
}

/**
 * Creates the Stripe coupon behind one of our promotions (AUD). `productIds` limits it to those products (plan restriction, or the setup fee
 * only); null means every product. Test-mode keys only.
 */
export async function createCoupon(i: CouponInput): Promise<{ id: string }> {
  testKeyOnly();
  const body: Record<string, string> = { name: i.name.slice(0, 40), duration: i.duration, "metadata[promotion_id]": i.promotionId };
  if (i.kind === "percent") {
    if (!Number.isInteger(i.percentOff) || i.percentOff! < 1 || i.percentOff! > 100) throw new StripeError(400, "bad_amount");
    body.percent_off = String(i.percentOff);
  } else {
    if (!Number.isInteger(i.amountOffCents) || i.amountOffCents! < 1 || i.amountOffCents! > 10_000_000) throw new StripeError(400, "bad_amount");
    body.amount_off = String(i.amountOffCents);
    body.currency = "aud";
  }
  if (i.duration === "repeating") body.duration_in_months = String(i.durationMonths ?? 0);
  (i.productIds ?? []).forEach((id, n) => { body[`applies_to[products][${n}]`] = id; });
  const r = await post("/v1/coupons", body, i.idempotencyKey);
  if (typeof r.id !== "string" || !/^[A-Za-z0-9_-]{3,100}$/.test(r.id) || r.livemode !== false) throw new StripeError(502, "bad_response");
  return { id: r.id };
}

export interface PromotionCodeInput { couponId: string; code: string; maxRedemptions: number | null; expiresAt: Date | null; customerId: string | null; idempotencyKey: string }

/** The code a customer types, tied to a coupon. A private offer is restricted to that customer's Stripe account when it has one. */
export async function createPromotionCode(i: PromotionCodeInput): Promise<{ id: string }> {
  testKeyOnly();
  const body: Record<string, string> = { "promotion[type]": "coupon", "promotion[coupon]": i.couponId, code: i.code };
  if (i.maxRedemptions) body.max_redemptions = String(i.maxRedemptions);
  if (i.expiresAt) body.expires_at = String(Math.floor(i.expiresAt.getTime() / 1000));
  if (i.customerId) body.customer = i.customerId;
  const r = await post("/v1/promotion_codes", body, i.idempotencyKey);
  if (typeof r.id !== "string" || !/^promo_[A-Za-z0-9_]{4,100}$/.test(r.id) || r.livemode !== false) throw new StripeError(502, "bad_response");
  return { id: r.id };
}

/** Switches a promotion code off in Stripe (it cannot be used for new checkouts). Already-off or unknown codes are fine. */
export async function deactivatePromotionCode(id: string): Promise<void> {
  testKeyOnly();
  if (!/^promo_[A-Za-z0-9_]{4,100}$/.test(id)) throw new StripeError(400, "bad_promotion");
  try { await post(`/v1/promotion_codes/${id}`, { active: "false" }, `deactivate-${id}`); }
  catch (e) { if (e instanceof StripeError && e.status === 404) return; throw e; }
}

export interface RemoteSubscriptionRow { id: string; status: string; current_period_end: number | null; org_id: string | null; interval: string | null; plan_key: string | null }

/** Read-only: every subscription Stripe holds (all statuses), newest first, up to `max`. Used only to compare with our records; never writes. */
export async function listSubscriptions(max = 1000): Promise<RemoteSubscriptionRow[]> {
  const rows: RemoteSubscriptionRow[] = [];
  let after: string | null = null;
  while (rows.length < max) {
    const page = await get(`/v1/subscriptions?status=all&limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ""}`);
    const data = Array.isArray(page.data) ? (page.data as Record<string, unknown>[]) : [];
    for (const s of data) {
      const meta = (s.metadata ?? {}) as Record<string, unknown>;
      const item = (((s.items as { data?: Record<string, unknown>[] } | undefined)?.data ?? [])[0] ?? {}) as Record<string, unknown>;
      const plan = (item.plan ?? {}) as Record<string, unknown>;
      rows.push({
        id: String(s.id), status: String(s.status),
        current_period_end: typeof s.current_period_end === "number" ? s.current_period_end : typeof item.current_period_end === "number" ? (item.current_period_end as number) : null,
        org_id: typeof meta.org_id === "string" ? meta.org_id : null,
        interval: plan.interval === "month" ? "monthly" : plan.interval === "year" ? "annual" : null,
        plan_key: typeof meta.plan_key === "string" ? meta.plan_key : null,
      });
    }
    if (page.has_more !== true || data.length === 0) break;
    after = String(data[data.length - 1]!.id);
  }
  return rows.slice(0, max);
}

/**
 * Sets how many facilities a subscription is charged for (prices are per facility). Only the quantity changes: same price, same plan. Stripe
 * prorates it: an added facility adds the part-period charge to the NEXT invoice, an archived one gives a credit there. Nothing is charged now.
 */
export async function updateSubscriptionQuantity(i: { subscriptionId: string; orgId: string; quantity: number; idempotencyKey: string }): Promise<{ from: number; to: number; changed: boolean }> {
  if (!/^sub_[A-Za-z0-9_]{4,200}$/.test(i.subscriptionId)) throw new StripeError(400, "bad_subscription");
  if (!Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 500) throw new StripeError(400, "bad_quantity");
  const current = await get(`/v1/subscriptions/${i.subscriptionId}`);
  const items = (current.items as { data?: { id?: unknown; quantity?: unknown }[] } | undefined)?.data ?? [];
  const item = items[0];
  if (typeof item?.id !== "string" || items.length !== 1) throw new StripeError(409, "unexpected_items");
  if ((current.metadata as Record<string, unknown> | undefined)?.org_id !== i.orgId) throw new StripeError(409, "wrong_subscription");   // never someone else's
  const from = typeof item.quantity === "number" ? item.quantity : 1;
  if (from === i.quantity) return { from, to: i.quantity, changed: false };
  await post(`/v1/subscriptions/${i.subscriptionId}`, {
    "items[0][id]": item.id, "items[0][quantity]": String(i.quantity), proration_behavior: "create_prorations",
  }, i.idempotencyKey);
  return { from, to: i.quantity, changed: true };
}

