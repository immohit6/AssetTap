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
    allow_promotion_codes: "true",
    "metadata[org_id]": i.orgId,
    "subscription_data[metadata][org_id]": i.orgId,
    "subscription_data[metadata][plan_key]": i.planKey,
    "subscription_data[metadata][interval]": i.interval,
  };
  if (i.setupPriceId) {
    body["line_items[1][price]"] = i.setupPriceId;
    body["line_items[1][quantity]"] = "1";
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
