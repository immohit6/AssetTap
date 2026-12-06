import "server-only";
import { serverEnv } from "@/lib/env";

/**
 * Minimal Stripe client over plain HTTPS (form-encoded, as Stripe documents). No SDK, so no new dependency.
 * Only Checkout and Customer Portal sessions are created here; card details never touch AssetTap.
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
