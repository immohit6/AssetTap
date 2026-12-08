import "server-only";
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

export interface PlanChangeInput {
  subscriptionId: string; priceId: string; planKey: string; interval: string; quantity: number; orgId: string; idempotencyKey: string;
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
    proration_behavior: "create_prorations",
    "metadata[org_id]": i.orgId,
    "metadata[plan_key]": i.planKey,
    "metadata[interval]": i.interval,
  }, i.idempotencyKey);
  return { status: typeof r.status === "string" ? r.status : "unknown" };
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
  if (i.customerId) body.customer = i.customerId;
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
