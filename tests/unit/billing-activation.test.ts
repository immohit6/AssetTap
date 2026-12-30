import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { INTERVALS, PRICE_ENV, SELF_SERVICE_PLANS, makeIntent, parseIntentParams, readIntent } from "@/lib/billing/plans";

const env: Record<string, unknown> = {};
const adminRpc = vi.fn();
const userRpc = vi.fn();
const userState = { user: { id: "u-1" } as { id: string } | null, membership: { org_id: "11111111-2222-4333-8444-555555555555" } as { org_id: string } | null };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/billing/catalogue", () => ({ planOnSale: async () => true }));   // every plan is on sale here; the switched-off cases are in checkout-promotion.test.ts
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: (fn: string, ...a: unknown[]) => (fn === "stripe_price_ids" ? Promise.resolve({ data: null, error: null }) : fn === "billing_lock_acquire" ? Promise.resolve({ data: "11111111-0000-4000-8000-000000000001", error: null }) : fn === "billing_lock_release" ? Promise.resolve({ data: null, error: null }) : adminRpc(fn, ...a)) }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: userState.user } }) },
    from: () => ({ select: () => ({ limit: () => ({ maybeSingle: async () => ({ data: userState.membership }) }) }) }),
    rpc: userRpc,
  }),
}));

import { billingMode, priceIdFor } from "@/lib/billing/readiness";
import { POST as checkoutPOST } from "@/app/api/billing/checkout/route";
import { POST as portalPOST } from "@/app/api/billing/portal/route";
import { GET as statusGET } from "@/app/api/billing/status/route";
import { GET as plansGET } from "@/app/api/plans/route";

describe("plan choice from the website is only a hint", () => {
  it("accepts allow-listed plans and intervals and ignores everything else", () => {
    expect(parseIntentParams("professional", "annual")).toEqual({ plan: "professional", interval: "annual" });
    expect(parseIntentParams("starter", undefined)).toEqual({ plan: "starter", interval: "monthly" });
    expect(parseIntentParams("starter", "weekly")).toEqual({ plan: "starter", interval: "monthly" });
    expect(parseIntentParams(["business", "starter"], ["annual"])).toEqual({ plan: "business", interval: "annual" });
    for (const bad of ["pilot", "enterprise", "STARTER", "starter ", "../admin", "", undefined, null, 5, { plan: "starter" }, "starter&x=1"]) {
      expect(parseIntentParams(bad, "monthly"), String(bad)).toBeNull();
    }
  });
  it("survives e-mail verification for 14 days, then falls back to the default trial", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    const stored = makeIntent({ plan: "business", interval: "annual" }, new Date("2026-12-01T00:00:00Z"));
    expect(readIntent(stored, now)).toEqual({ plan: "business", interval: "annual", fromIntent: true });
    expect(readIntent(makeIntent({ plan: "business", interval: "annual" }, new Date("2026-11-20T00:00:00Z")), now)).toMatchObject({ plan: "starter", fromIntent: false });
  });
  it("ignores tampered or malformed stored values and future-dated ones", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    for (const bad of [null, undefined, "x", 3, {}, { plan: "pilot", interval: "monthly", at: now.toISOString() }, { plan: "starter", interval: "yearly", at: now.toISOString() },
      { plan: "starter", interval: "monthly", at: "not a date" }, { plan: "starter", interval: "monthly", at: "2027-06-01T00:00:00Z" }, { plan: "starter", interval: "monthly" }]) {
      expect(readIntent(bad, now), JSON.stringify(bad)).toEqual({ plan: "starter", interval: "monthly", fromIntent: false });
    }
  });
});

describe("billing mode and price mapping (the drift guard)", () => {
  const full = (over: Record<string, unknown> = {}) => ({
    STRIPE_SECRET_KEY: "sk_test_0123456789abcdef", STRIPE_WEBHOOK_SECRET: "whsec_0123456789abcdef", STRIPE_ALLOW_LIVE: false,
    ...Object.fromEntries(SELF_SERVICE_PLANS.flatMap((p) => INTERVALS.map((i) => [PRICE_ENV[p][i], `price_${p}_${i}`]))), ...over,
  });
  it("has exactly one price setting for every plan and interval, and no two the same", () => {
    const names = SELF_SERVICE_PLANS.flatMap((p) => INTERVALS.map((i) => PRICE_ENV[p][i]));
    expect(names).toHaveLength(6);
    expect(new Set(names).size).toBe(6);
  });
  it("is enquiry-only unless the key, webhook secret and all six prices are present", () => {
    expect(billingMode(full())).toBe("test");
    expect(billingMode({})).toBe("enquiry");
    expect(billingMode(full({ STRIPE_SECRET_KEY: undefined }))).toBe("enquiry");
    expect(billingMode(full({ STRIPE_WEBHOOK_SECRET: undefined }))).toBe("enquiry");
    expect(billingMode(full({ [PRICE_ENV.business.annual]: undefined }))).toBe("enquiry");
  });
  it("never switches on a live key without the owner's approval, and never accepts an unknown key", () => {
    expect(billingMode(full({ STRIPE_SECRET_KEY: "sk_live_0123456789abcdef" }))).toBe("enquiry");
    expect(billingMode(full({ STRIPE_SECRET_KEY: "sk_live_0123456789abcdef", STRIPE_ALLOW_LIVE: true }))).toBe("live");
    expect(billingMode(full({ STRIPE_SECRET_KEY: "rk_0123456789abcdef" }))).toBe("enquiry");
  });
  it("resolves prices on the server only", () => {
    expect(priceIdFor("starter", "annual", full())).toBe("price_starter_annual");
    expect(priceIdFor("starter", "annual", {})).toBeNull();
  });
});

// ---- a local stand-in for Stripe, so the real client code and routes run end to end without any network or real key
interface Seen { path: string; auth: string | undefined; idem: string | undefined; form: URLSearchParams }
let stripe: http.Server; let seen: Seen[] = []; let reply: { status: number; body: unknown } = { status: 200, body: {} };
const ORG = "11111111-2222-4333-8444-555555555555";
const activation = (over: Record<string, unknown> = {}) => ({
  state: "payment_required", plan_key: "starter", plan_name: "Essential", interval: "monthly", status: "incomplete", trial_ends_at: null, current_period_end: null,
  past_due_since: null, grace_ends_at: null, restricted_reason: null, has_payment_account: false, pending_checkout: null,
  operational: false, activated_at: null, setup_fee_due: false,
  facilities: [{ id: "f1", name: "One", plan_key: "starter", plan_name: "Essential", asset_limit: 10, active_assets: 2 }, { id: "f2", name: "Two", plan_key: "starter", plan_name: "Essential", asset_limit: 10, active_assets: 0 }], ...over,
});
const post = (handler: (r: never) => Promise<Response>, body: unknown, headers: Record<string, string> = { origin: "https://app.example.test" }) =>
  handler(new Request("https://app.example.test/api/x", { method: "POST", body: body === undefined ? undefined : JSON.stringify(body), headers }) as never);

beforeAll(async () => {
  stripe = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", auth: req.headers.authorization, idem: req.headers["idempotency-key"] as string | undefined, form: new URLSearchParams(raw) });
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((r) => stripe.listen(0, "127.0.0.1", r));
});
afterAll(() => { stripe.close(); });
beforeEach(() => {
  seen = []; adminRpc.mockReset(); userRpc.mockReset();
  userState.user = { id: "u-1" }; userState.membership = { org_id: ORG };
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, {
    APP_URL: "https://app.example.test", STRIPE_SECRET_KEY: "sk_test_0123456789abcdef", STRIPE_WEBHOOK_SECRET: "whsec_0123456789abcdef", STRIPE_ALLOW_LIVE: false,
    STRIPE_API_BASE: `http://127.0.0.1:${(stripe.address() as AddressInfo).port}`,
    ...Object.fromEntries(SELF_SERVICE_PLANS.flatMap((p) => INTERVALS.map((i) => [PRICE_ENV[p][i], `price_${p}_${i}`]))),
  });
  reply = { status: 200, body: { id: "cs_test_123", url: "https://checkout.stripe.com/c/pay/cs_test_123" } };
  userRpc.mockResolvedValue({ data: activation(), error: null });
  adminRpc.mockImplementation(async (fn: string) => (fn === "billing_customer_id" ? { data: null, error: null } : { data: null, error: null }));
});

describe("POST /api/billing/checkout", () => {
  it("creates a Stripe-hosted test checkout with server-resolved price, organisation and quantity, and records it", async () => {
    const res = await post(checkoutPOST as never, { plan: "professional", interval: "annual" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_123" });
    const s = seen[0]!;
    expect(s.path).toBe("/v1/checkout/sessions");
    expect(s.auth).toBe("Bearer sk_test_0123456789abcdef");
    expect(s.idem).toMatch(/^[0-9a-f]{48}$/);
    expect(s.form.get("mode")).toBe("subscription");
    expect(s.form.get("line_items[0][price]")).toBe("price_professional_annual");
    expect(s.form.get("line_items[0][quantity]")).toBe("2");   // one per facility
    expect(s.form.get("client_reference_id")).toBe(ORG);
    expect(s.form.get("subscription_data[metadata][org_id]")).toBe(ORG);
    expect(s.form.get("subscription_data[metadata][plan_key]")).toBe("professional");
    expect(s.form.get("success_url")).toBe("https://app.example.test/manage/billing?checkout=return");
    expect([...s.form.keys()].some((k) => /card|payment_method_data|cvc/i.test(k))).toBe(false);   // no card data, ever
    expect(adminRpc).toHaveBeenCalledWith("record_billing_checkout", { p_org: ORG, p_session: "cs_test_123", p_plan: "professional", p_interval: "annual", p_user: "u-1", p_setup_fee: false });
    expect(s.form.get("line_items[1][price]")).toBeNull();   // no setup fee price configured
    // GST: Stripe Tax adds 10% on top of the ex-GST price, from the address the customer gives; a business can add its ABN.
    expect(s.form.get("automatic_tax[enabled]")).toBe("true");
    expect(s.form.get("billing_address_collection")).toBe("required");
    expect(s.form.get("tax_id_collection[enabled]")).toBe("true");
  });
  it("adds the one-off setup fee only before first activation, and only when a setup-fee price is configured", async () => {
    env.STRIPE_PRICE_SETUP_FEE = "price_setup_once";
    userRpc.mockResolvedValue({ data: activation({ setup_fee_due: true }), error: null });
    await post(checkoutPOST as never, { plan: "starter", interval: "monthly" });
    expect(seen[0]!.form.get("line_items[1][price]")).toBe("price_setup_once");
    expect(seen[0]!.form.get("line_items[1][quantity]")).toBe("1");
    expect(adminRpc).toHaveBeenCalledWith("record_billing_checkout", expect.objectContaining({ p_setup_fee: true }));
    seen = [];
    userRpc.mockResolvedValue({ data: activation({ state: "cancelled", setup_fee_due: false }), error: null });
    await post(checkoutPOST as never, { plan: "starter", interval: "monthly" });
    expect(seen[0]!.form.get("line_items[1][price]")).toBeNull();   // re-subscribing after an ended subscription: no second setup fee
  });
  it("expires earlier unfinished checkout links before creating a new one, so a customer can't pay twice", async () => {
    adminRpc.mockImplementation(async (fn: string) => (fn === "open_checkout_sessions" ? { data: ["cs_old_1"], error: null } : { data: null, error: null }));
    const res = await post(checkoutPOST as never, { plan: "starter", interval: "monthly" });
    expect(res.status).toBe(200);
    expect(seen.map((x) => x.path)).toEqual(["/v1/checkout/sessions/cs_old_1/expire", "/v1/checkout/sessions"]);
  });
  it("refuses a new checkout for an organisation that is already paying, approved or suspended", async () => {
    for (const state of ["active", "pilot", "past_due_grace", "past_due_restricted", "suspended"]) {
      userRpc.mockResolvedValue({ data: activation({ state, operational: true }), error: null });
      const res = await post(checkoutPOST as never, { plan: "starter", interval: "monthly" });
      expect(res.status, state).toBe(409);
    }
    expect(seen).toHaveLength(0);
  });
  it("repeating the same request reuses the same idempotency key", async () => {
    await post(checkoutPOST as never, { plan: "starter", interval: "monthly" });
    await post(checkoutPOST as never, { plan: "starter", interval: "monthly" });
    await post(checkoutPOST as never, { plan: "starter", interval: "annual" });
    expect(seen[0]!.idem).toBe(seen[1]!.idem);
    expect(seen[2]!.idem).not.toBe(seen[0]!.idem);
  });
  it("ignores nothing the browser could forge: extra fields (price, organisation, customer) are rejected outright", async () => {
    for (const extra of [{ price: "price_cheap" }, { org_id: "other" }, { amount: 1 }, { customer: "cus_x" }]) {
      const res = await post(checkoutPOST as never, { plan: "starter", interval: "monthly", ...extra });
      expect(res.status).toBe(400);
    }
    expect(seen).toHaveLength(0);
  });
  it("refuses internal, unknown or tampered plans and intervals", async () => {
    for (const body of [{ plan: "pilot", interval: "monthly" }, { plan: "enterprise", interval: "monthly" }, { plan: "starter", interval: "weekly" }, { plan: "x".repeat(50), interval: "monthly" }]) {
      const res = await post(checkoutPOST as never, body);
      expect([400]).toContain(res.status);
    }
    expect(seen).toHaveLength(0);
  });
  it("needs a signed-in billing owner of the same site", async () => {
    userState.user = null;
    expect((await post(checkoutPOST as never, { plan: "starter", interval: "monthly" })).status).toBe(401);
    userState.user = { id: "u-1" };
    userRpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Not authorised" } });
    expect((await post(checkoutPOST as never, { plan: "starter", interval: "monthly" })).status).toBe(403);
    userRpc.mockResolvedValue({ data: activation(), error: null });
    expect((await post(checkoutPOST as never, { plan: "starter", interval: "monthly" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(checkoutPOST as never, { plan: "starter", interval: "monthly" }, {})).status).toBe(403);
    expect(seen).toHaveLength(0);
  });
  it("is unavailable (never a fake success) when online purchase is not configured", async () => {
    delete env.STRIPE_SECRET_KEY;
    const res = await post(checkoutPOST as never, { plan: "starter", interval: "monthly" });
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("checkout_unavailable");
    expect(seen).toHaveLength(0);
  });
  it("refuses a duplicate subscription and points to the portal", async () => {
    userRpc.mockResolvedValue({ data: activation({ state: "active", has_payment_account: true }), error: null });
    const res = await post(checkoutPOST as never, { plan: "business", interval: "monthly" });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("already_subscribed");
  });
  it("allows a new checkout after cancellation, reusing the same payment customer", async () => {
    userRpc.mockResolvedValue({ data: activation({ state: "cancelled", has_payment_account: true }), error: null });
    adminRpc.mockImplementation(async (fn: string) => ({ data: fn === "billing_customer_id" ? "cus_existing" : null, error: null }));
    expect((await post(checkoutPOST as never, { plan: "starter", interval: "monthly" })).status).toBe(200);
    expect(seen[0]!.form.get("customer")).toBe("cus_existing");
    expect(seen[0]!.form.get("customer_update[address]")).toBe("auto");   // Stripe needs this to work out GST and keep the ABN for a returning customer
    expect(seen[0]!.form.get("customer_update[name]")).toBe("auto");
  });
  it("reports a provider failure plainly and never as success or with provider detail", async () => {
    reply = { status: 402, body: { error: { code: "card_declined", message: "secret detail" } } };
    const res = await post(checkoutPOST as never, { plan: "starter", interval: "monthly" });
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("secret detail");
    expect(adminRpc).not.toHaveBeenCalledWith("record_billing_checkout", expect.anything());
  });
  it("refuses a checkout URL that is not https", async () => {
    reply = { status: 200, body: { id: "cs_x", url: "http://evil.example/pay" } };
    expect((await post(checkoutPOST as never, { plan: "starter", interval: "monthly" })).status).toBe(502);
  });
});

describe("POST /api/billing/portal and GET /api/billing/status", () => {
  it("opens the hosted portal only for an existing payment account", async () => {
    expect((await post(portalPOST as never, undefined)).status).toBe(409);
    adminRpc.mockImplementation(async (fn: string) => ({ data: fn === "billing_customer_id" ? "cus_1" : null, error: null }));
    reply = { status: 200, body: { url: "https://billing.stripe.com/p/session/abc" } };
    const res = await post(portalPOST as never, undefined);
    expect(res.status).toBe(200);
    expect(seen[0]!.path).toBe("/v1/billing_portal/sessions");
    expect(seen[0]!.form.get("customer")).toBe("cus_1");
  });
  it("reports the verified state with the mode, and needs a billing owner", async () => {
    const ok = await statusGET();
    expect(await ok.json()).toMatchObject({ ok: true, mode: "test", status: { state: "payment_required", plan_key: "starter" } });
    userState.user = null;
    expect((await statusGET()).status).toBe(401);
  });
});

describe("GET /api/plans (public catalogue)", () => {
  const catalogue = { trial_days: 30, grace_days: 7, plans: [{ key: "starter", name: "Essential", version: 1, monthly_cents: 990, annual_cents: 9900, tax_treatment: "exclusive", active_assets_per_facility: 10, staff: "unlimited", features: [] }] };
  it("returns the catalogue with currency, tax treatment, no trial (0 days) and the readiness mode, and is cacheable", async () => {
    adminRpc.mockResolvedValue({ data: catalogue, error: null });
    const res = await plansGET();
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, currency: "AUD", tax: "exclusive", mode: "test", trial_days: 0, grace_days: 7, trial_requires_card: false, catalogue_version: 1 });
    expect(body.plans[0]).toMatchObject({ key: "starter", monthly_cents: 990, annual_cents: 9900, active_assets_per_facility: 10 });
    expect(res.headers.get("cache-control")).toContain("s-maxage");
    expect(JSON.stringify(body)).not.toMatch(/price_|sk_test|whsec|cus_/);   // no provider ids or secrets
  });
  it("says enquiry (never test or live) when payment is not configured, and fails closed when the catalogue is unreadable", async () => {
    adminRpc.mockResolvedValue({ data: catalogue, error: null });
    delete env.STRIPE_SECRET_KEY;
    expect((await (await plansGET()).json()).mode).toBe("enquiry");
    adminRpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const res = await plansGET();
    expect(res.status).toBe(503);
    expect((await res.json()).mode).toBe("enquiry");
  });
});
