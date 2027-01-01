import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, unknown> = {};
const rpc = vi.fn();
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("server-only", () => ({}));
// `cache` memoises per request in the app; each test here is its own "request".
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(f: T) => f }));

import { centsToDollars, dollarsToCents } from "@/lib/billing/money";
import { billingModeWith } from "@/lib/billing/readiness";
import { currentBillingMode, planForStripePrice, resolvePriceId, resolveSetupPriceId } from "@/lib/billing/pricing";
import { createCoupon, createPrice, createProduct, createPromotionCode, deactivatePromotionCode, StripeError } from "@/lib/billing/stripe";

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", STRIPE_ALLOW_LIVE: false });
  rpc.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("money entry", () => {
  it("turns dollars into whole cents without floating point surprises", () => {
    expect(dollarsToCents("29")).toBe(2900);
    expect(dollarsToCents("29.9")).toBe(2990);
    expect(dollarsToCents("29.90")).toBe(2990);
    expect(dollarsToCents("0.10")).toBe(10);
    expect(dollarsToCents("19.99")).toBe(1999);   // 19.99 * 100 is 1998.9999999999998 in floating point
    expect(dollarsToCents(" 49 ")).toBe(4900);
    expect(dollarsToCents("100000")).toBe(10_000_000);
  });
  it("refuses anything that is not a plain dollar amount", () => {
    for (const bad of ["", "-1", "+5", "1,000", "29.999", "1e3", "$29", "abc", "29.", ".5", "1000000", null, undefined, 29]) expect(dollarsToCents(bad)).toBeNull();
  });
  it("shows cents as dollars", () => expect(centsToDollars(9900)).toBe("$99.00"));
});

describe("billing mode", () => {
  it("needs keys, a webhook secret and a price for every plan and interval; live needs the owner's approval", () => {
    expect(billingModeWith(env, true)).toBe("test");
    expect(billingModeWith(env, false)).toBe("enquiry");
    expect(billingModeWith({ ...env, STRIPE_WEBHOOK_SECRET: undefined }, true)).toBe("enquiry");
    expect(billingModeWith({ ...env, STRIPE_SECRET_KEY: "sk_live_x" }, true)).toBe("enquiry");
    expect(billingModeWith({ ...env, STRIPE_SECRET_KEY: "sk_live_x", STRIPE_ALLOW_LIVE: true }, true)).toBe("live");
  });
});

const published = (over: object = {}) => ({ version: 2, setup_fee_cents: 9900, monthly: "price_m", annual: "price_a", setup: "price_s", ...over });
const dbHas = (byPlan: Record<string, object | null>) => rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
  fn === "stripe_price_ids" ? { data: byPlan[args.p_plan as string] ?? null, error: null } : { data: null, error: null });

describe("where prices come from", () => {
  it("uses the prices created in the portal first; the settings only for the original version, never the browser", async () => {
    env.STRIPE_PRICE_STARTER_MONTHLY = "price_env_m";
    env.STRIPE_PRICE_STARTER_ANNUAL = "price_env_a";
    dbHas({ starter: published({ annual: null }), professional: published({ version: 1, annual: null, monthly: null }) });
    expect(await resolvePriceId("starter", "monthly")).toBe("price_m");      // portal price wins over the old setting
    expect(await resolvePriceId("starter", "annual")).toBeNull();            // a later version with no price of its own never uses an older price (audit finding 4)
    env.STRIPE_PRICE_PROFESSIONAL_ANNUAL = "price_env_pa";
    expect(await resolvePriceId("professional", "annual")).toBe("price_env_pa");   // the original version (1) uses the settings
    expect(await resolvePriceId("business", "monthly")).toBeNull();          // no published version and no setting: not available
  });
  it("asks the database for the mode of the configured key", async () => {
    dbHas({});
    await resolvePriceId("starter", "monthly");
    expect(rpc).toHaveBeenCalledWith("stripe_price_ids", { p_plan: "starter", p_livemode: false });
    env.STRIPE_SECRET_KEY = "sk_live_x";
    rpc.mockClear();
    await resolvePriceId("starter", "monthly");
    expect(rpc).toHaveBeenCalledWith("stripe_price_ids", { p_plan: "starter", p_livemode: true });
  });
  it("offers no price at all when the database cannot be reached: never an old one (audit finding 4)", async () => {
    env.STRIPE_PRICE_BUSINESS_MONTHLY = "price_env_b";
    rpc.mockRejectedValue(new Error("down"));
    expect(await resolvePriceId("business", "monthly")).toBeNull();
    expect(await resolvePriceId("starter", "monthly")).toBeNull();
  });
  it("charges the setup fee of the published version, and never an old shared fee over it (audit finding 3)", async () => {
    env.STRIPE_PRICE_SETUP_FEE = "price_env_setup";
    dbHas({ starter: published(), professional: published({ setup: null }), business: published({ setup_fee_cents: 0, setup: null }) });
    expect(await resolveSetupPriceId("starter")).toBe("price_s");
    await expect(resolveSetupPriceId("professional")).rejects.toThrow(/setup fee/i);   // a fee is published but its price is missing: checkout must refuse, not drop it
    expect(await resolveSetupPriceId("business")).toBeNull();                          // a published zero fee charges nothing, whatever the old setting says
  });
  it("online purchase is on once every plan has both prices, from the portal or settings, and off if any is missing", async () => {
    dbHas({ starter: published(), professional: published(), business: published() });
    expect(await currentBillingMode()).toBe("test");
    dbHas({ starter: published(), professional: published(), business: published({ annual: null }) });
    expect(await currentBillingMode()).toBe("enquiry");
    env.STRIPE_PRICE_BUSINESS_ANNUAL = "price_env_ba";
    expect(await currentBillingMode()).toBe("enquiry");   // a later version's missing price is not rescued by an old setting
    dbHas({ starter: published(), professional: published(), business: published({ version: 1, annual: null }) });
    expect(await currentBillingMode()).toBe("test");      // the original version may use the settings
    delete env.STRIPE_WEBHOOK_SECRET;
    expect(await currentBillingMode()).toBe("enquiry");
  });
  it("identifies a price's plan from the database, then settings; unknown prices stay unknown", async () => {
    env.STRIPE_PRICE_STARTER_MONTHLY = "price_env_m";
    rpc.mockImplementation(async (_fn: string, a: { p_price_id: string }) => ({ data: a.p_price_id === "price_portal" ? { plan_key: "business", version: 2 } : null, error: null }));
    expect(await planForStripePrice("price_portal")).toEqual({ plan: "business", version: 2 });
    expect(await planForStripePrice("price_env_m")).toEqual({ plan: "starter", version: null });
    expect(await planForStripePrice("price_other")).toBeNull();
  });
});

describe("creating a Stripe price", () => {
  const input = { kind: "recurring", interval: "monthly", amountCents: 2900, planKey: "starter", version: 2, displayName: "Essential", productId: "prod_essential_1", idempotencyKey: "k1" } as const;
  const stubFetch = (response: unknown, ok = true) => {
    const f = vi.fn(async () => ({ ok, status: ok ? 200 : 400, json: async () => response }));
    vi.stubGlobal("fetch", f);
    return f;
  };
  it("sends AUD, tax exclusive, the right interval, the plan identity and a fixed idempotency key", async () => {
    const f = stubFetch({ id: "price_new_abc123", livemode: false });
    expect(await createPrice(input)).toEqual({ id: "price_new_abc123", livemode: false });
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://api.stripe.com/v1/prices");
    const body = new URLSearchParams(init.body);
    expect(Object.fromEntries(body)).toMatchObject({ currency: "aud", unit_amount: "2900", tax_behavior: "exclusive", "recurring[interval]": "month", product: "prod_essential_1", nickname: "Essential v2 monthly", "metadata[plan_key]": "starter", "metadata[plan_version]": "2", "metadata[kind]": "recurring" });
    expect(Object.fromEntries(body)).not.toHaveProperty("product_data[name]");   // an inline product would become an un-archivable default price
    expect(init.headers["Idempotency-Key"]).toBe("k1");
    expect(init.headers.Authorization).toBe("Bearer sk_test_x");
  });
  it("makes a yearly price with the year interval, and a setup fee with no recurrence", async () => {
    const f = stubFetch({ id: "price_new_abc123", livemode: false });
    await createPrice({ ...input, interval: "annual", amountCents: 29000 });
    await createPrice({ ...input, kind: "setup", interval: "once", amountCents: 9900 });
    const bodies = f.mock.calls.map((c) => Object.fromEntries(new URLSearchParams((c as unknown as [string, { body: string }])[1].body)));
    expect(bodies[0]!["recurring[interval]"]).toBe("year");
    expect(bodies[1]).not.toHaveProperty("recurring[interval]");
    expect(bodies[1]!.nickname).toBe("Essential v2 setup fee");
  });
  it("is refused for a live key (before any request is sent), a missing key, and bad amounts", async () => {
    const f = stubFetch({ id: "price_new_abc123", livemode: false });
    env.STRIPE_SECRET_KEY = "sk_live_x";
    env.STRIPE_ALLOW_LIVE = true;                        // even with live billing "approved" for checkout, portal price creation stays test-only
    await expect(createPrice(input)).rejects.toMatchObject({ code: "test_mode_only" });
    delete env.STRIPE_SECRET_KEY;
    await expect(createPrice(input)).rejects.toMatchObject({ code: "test_mode_only" });
    env.STRIPE_SECRET_KEY = "sk_test_x";
    for (const amountCents of [0, -5, 1.5, 10_000_001]) await expect(createPrice({ ...input, amountCents })).rejects.toMatchObject({ code: "bad_amount" });
    await expect(createPrice({ ...input, productId: "essential" })).rejects.toMatchObject({ code: "bad_product" });
    expect(f).not.toHaveBeenCalled();
  });
  it("does not trust a reply that is not a test-mode price with a well-formed id", async () => {
    stubFetch({ id: "price_new_abc123", livemode: true });
    await expect(createPrice(input)).rejects.toBeInstanceOf(StripeError);
    stubFetch({ id: "prod_not_a_price", livemode: false });
    await expect(createPrice(input)).rejects.toMatchObject({ code: "bad_response" });
  });
  it("turns a Stripe error into a short code, never the raw message", async () => {
    stubFetch({ error: { code: "rate_limit", message: "secret details sk_test_y" } }, false);
    await expect(createPrice(input)).rejects.toMatchObject({ code: "rate_limit", message: "Stripe 400 rate_limit" });
  });
});

describe("creating a Stripe product", () => {
  it("names it for the plan, marks it with our plan key, and is test-mode only", async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: "prod_new_12345", livemode: false }) }));
    vi.stubGlobal("fetch", f);
    expect(await createProduct({ planKey: "starter", kind: "setup", displayName: "Essential", idempotencyKey: "p1" })).toEqual({ id: "prod_new_12345" });
    const [url, init] = f.mock.calls[0] as unknown as [string, { body: string; headers: Record<string, string> }];
    expect(url).toBe("https://api.stripe.com/v1/products");
    expect(Object.fromEntries(new URLSearchParams(init.body))).toMatchObject({ name: "AssetTap Essential setup fee", "metadata[plan_key]": "starter", "metadata[kind]": "setup" });
    expect(init.headers["Idempotency-Key"]).toBe("p1");
    env.STRIPE_SECRET_KEY = "sk_live_x";
    await expect(createProduct({ planKey: "starter", kind: "plan", displayName: "Essential", idempotencyKey: "p2" })).rejects.toMatchObject({ code: "test_mode_only" });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("is not trusted if the reply is not a well-formed test-mode product", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: "price_not_a_product", livemode: false }) })));
    await expect(createProduct({ planKey: "starter", kind: "plan", displayName: "Essential", idempotencyKey: "p3" })).rejects.toMatchObject({ code: "bad_response" });
  });
});

describe("Stripe coupons and promotion codes", () => {
  const stub = (reply: unknown, ok = true, status = 200) => { const f = vi.fn(async () => ({ ok, status, json: async () => reply })); vi.stubGlobal("fetch", f); return f; };
  const sent = (f: ReturnType<typeof vi.fn>, n = 0) => Object.fromEntries(new URLSearchParams((f.mock.calls[n] as unknown as [string, { body: string }])[1].body));
  const base = { name: "Welcome", kind: "percent", percentOff: 10, amountOffCents: null, duration: "once", durationMonths: null, productIds: null, promotionId: "p1", idempotencyKey: "k" } as const;
  it("a percentage coupon carries no currency; a fixed one is in AUD; repeating needs months; products limit what it touches", async () => {
    const f = stub({ id: "coupon_abc", livemode: false });
    await createCoupon(base);
    await createCoupon({ ...base, kind: "fixed", percentOff: null, amountOffCents: 2000, duration: "repeating", durationMonths: 6, productIds: ["prod_one_1234", "prod_two_1234"] });
    expect(sent(f, 0)).toMatchObject({ percent_off: "10", duration: "once", "metadata[promotion_id]": "p1" });
    expect(sent(f, 0)).not.toHaveProperty("currency");
    expect(sent(f, 0)).not.toHaveProperty("applies_to[products][0]");
    expect(sent(f, 1)).toMatchObject({ amount_off: "2000", currency: "aud", duration: "repeating", duration_in_months: "6", "applies_to[products][0]": "prod_one_1234", "applies_to[products][1]": "prod_two_1234" });
  });
  it("refuses bad amounts and live keys before any request", async () => {
    const f = stub({ id: "coupon_abc", livemode: false });
    for (const percentOff of [0, 101, 1.5]) await expect(createCoupon({ ...base, percentOff })).rejects.toMatchObject({ code: "bad_amount" });
    await expect(createCoupon({ ...base, kind: "fixed", percentOff: null, amountOffCents: 0 })).rejects.toMatchObject({ code: "bad_amount" });
    env.STRIPE_SECRET_KEY = "sk_live_x";
    await expect(createCoupon(base)).rejects.toMatchObject({ code: "test_mode_only" });
    await expect(createPromotionCode({ couponId: "coupon_abc", code: "X", maxRedemptions: null, expiresAt: null, customerId: null, idempotencyKey: "k" })).rejects.toMatchObject({ code: "test_mode_only" });
    await expect(deactivatePromotionCode("promo_abcde")).rejects.toMatchObject({ code: "test_mode_only" });
    expect(f).not.toHaveBeenCalled();
  });
  it("a promotion code uses the current Stripe shape, with the limit, expiry and customer when given", async () => {
    const f = stub({ id: "promo_abc123", livemode: false });
    await createPromotionCode({ couponId: "coupon_abc", code: "WELCOME10", maxRedemptions: 5, expiresAt: new Date("2027-01-01T00:00:00Z"), customerId: "cus_1", idempotencyKey: "k" });
    expect(sent(f)).toEqual({ "promotion[type]": "coupon", "promotion[coupon]": "coupon_abc", code: "WELCOME10", max_redemptions: "5", expires_at: "1798761600", customer: "cus_1" });
    await createPromotionCode({ couponId: "coupon_abc", code: "OPEN", maxRedemptions: null, expiresAt: null, customerId: null, idempotencyKey: "k2" });
    expect(sent(f, 1)).toEqual({ "promotion[type]": "coupon", "promotion[coupon]": "coupon_abc", code: "OPEN" });
  });
  it("does not trust a reply that is not a test-mode object with a well-formed id", async () => {
    stub({ id: "promo_abc123", livemode: true });
    await expect(createPromotionCode({ couponId: "coupon_abc", code: "X", maxRedemptions: null, expiresAt: null, customerId: null, idempotencyKey: "k" })).rejects.toMatchObject({ code: "bad_response" });
    stub({ livemode: false });                      // no id at all (coupon ids are free-form, so presence and mode are what can be checked)
    await expect(createCoupon(base)).rejects.toBeInstanceOf(StripeError);
    stub({ id: "coupon_abc", livemode: true });
    await expect(createCoupon(base)).rejects.toMatchObject({ code: "bad_response" });
  });
  it("switching a code off sends active=false, tolerates a code Stripe no longer knows, and rejects a malformed id", async () => {
    const f = stub({ id: "promo_abc123", active: false });
    await deactivatePromotionCode("promo_abc123");
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("https://api.stripe.com/v1/promotion_codes/promo_abc123");
    expect(sent(f)).toEqual({ active: "false" });
    stub({ error: { code: "resource_missing" } }, false, 404);
    await expect(deactivatePromotionCode("promo_gone123")).resolves.toBeUndefined();
    stub({ error: { code: "api_error" } }, false, 500);
    await expect(deactivatePromotionCode("promo_abc123")).rejects.toMatchObject({ code: "api_error" });
    await expect(deactivatePromotionCode("../customers")).rejects.toMatchObject({ code: "bad_promotion" });
  });
});
