import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, unknown> = {};
const adminRpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: (fn: string, ...a: unknown[]) => (fn === "stripe_price_ids" ? Promise.resolve({ data: null, error: null }) : fn === "billing_lock_acquire" ? Promise.resolve({ data: "11111111-0000-4000-8000-000000000001", error: null }) : fn === "billing_lock_release" ? Promise.resolve({ data: null, error: null }) : adminRpc(fn, ...a)) }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getManagerContext: vi.fn() }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(f: T) => f }));

import { parsePlanChangeQuote, previewPlanChange, StripeError } from "@/lib/billing/stripe";
import { getUpgradeOptions, listUpgradeRequests, quoteUpgrade, requestUpgrade } from "@/lib/billing/upgrade";

const ORG = "11111111-2222-4333-8444-555555555555";
const FAC = "22222222-2222-4333-8444-555555555555";

// The shape Stripe returned for a real test-mode upgrade preview (Standard annual to Plus annual, a few hours into the year).
const realPreview = {
  amount_due: 19999, currency: "aud",
  lines: { data: [
    { amount: -19898, period: { end: 1828437218 }, parent: { subscription_item_details: { proration: true } } },
    { amount: 39897, period: { end: 1828437218 }, parent: { subscription_item_details: { proration: true } } },
  ] },
};

describe("reading Stripe's upgrade preview", () => {
  it("takes the amount due today, the credit for unused time, the charge for the rest, and the renewal date", () => {
    expect(parsePlanChangeQuote(realPreview)).toEqual({
      dueTodayCents: 19999, creditCents: 19898, chargeCents: 39897, currency: "AUD", renewsAt: new Date(1828437218 * 1000).toISOString(), taxCents: 0,
    });
  });
  it("also reads the older line layout", () => {
    const q = parsePlanChangeQuote({ amount_due: 500, currency: "aud", lines: { data: [{ amount: -100, proration: true }, { amount: 600, proration: true }, { amount: 1000 }] } });
    expect([q.creditCents, q.chargeCents, q.dueTodayCents]).toEqual([100, 600, 500]);   // an ordinary (non-proration) line is not counted as proration
  });
  it("refuses amounts that are not whole numbers or a missing currency, instead of guessing", () => {
    for (const bad of [
      { ...realPreview, amount_due: "199.99" }, { ...realPreview, amount_due: 1.5 }, { ...realPreview, amount_due: -1 },
      { ...realPreview, currency: undefined }, { ...realPreview, lines: { data: [{ amount: "x" }] } },
    ]) expect(() => parsePlanChangeQuote(bad as never)).toThrow(StripeError);
  });
  it("reads the GST Stripe adds (already inside the amount due), in the newer and older layouts", () => {
    expect(parsePlanChangeQuote({ ...realPreview, amount_due: 21999, total_taxes: [{ amount: 2000 }] }).taxCents).toBe(2000);
    expect(parsePlanChangeQuote({ ...realPreview, amount_due: 21999, tax: 2000 }).taxCents).toBe(2000);
    expect(parsePlanChangeQuote({ ...realPreview, total_taxes: [] }).taxCents).toBe(0);
    expect(() => parsePlanChangeQuote({ ...realPreview, total_taxes: [{ amount: 1.5 }] } as never)).toThrow(StripeError);
  });
  it("an upgrade whose credit covers the charge is due nothing today", () => {
    expect(parsePlanChangeQuote({ amount_due: 0, currency: "aud", lines: { data: [] } })).toMatchObject({ dueTodayCents: 0, renewsAt: null });
  });
});

type Call = { url: string; method: string; body: URLSearchParams };
let calls: Call[] = [];
let sub: Record<string, unknown> = {};
beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", STRIPE_PRICE_PLUS_ANNUAL: "price_plus_y", STRIPE_PRICE_PLUS_MONTHLY: "price_plus_m",
    STRIPE_PRICE_STANDARD_ANNUAL: "p1", STRIPE_PRICE_STANDARD_MONTHLY: "p2", STRIPE_PRICE_ESSENTIAL_ANNUAL: "p3", STRIPE_PRICE_ESSENTIAL_MONTHLY: "p4" });
  calls = []; adminRpc.mockReset();
  sub = { id: "sub_test123", customer: "cus_1", metadata: { org_id: ORG }, items: { data: [{ id: "si_1" }] } };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: new URLSearchParams(String(init?.body ?? "")) });
    return new Response(JSON.stringify((init?.method ?? "GET") === "GET" ? sub : realPreview), { status: 200 });
  }));
});

describe("asking Stripe for the upgrade preview", () => {
  it("sends the subscription, its item and the new price, asks for the invoice-now behaviour, and creates nothing", async () => {
    const q = await previewPlanChange({ subscriptionId: "sub_test123", priceId: "price_plus_y", quantity: 2, orgId: ORG });
    expect(q.dueTodayCents).toBe(19999);
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("https://api.stripe.com/v1/invoices/create_preview");
    expect(Object.fromEntries(post.body)).toEqual({
      customer: "cus_1", subscription: "sub_test123", "subscription_details[items][0][id]": "si_1", "subscription_details[items][0][price]": "price_plus_y",
      "subscription_details[items][0][quantity]": "2", "subscription_details[proration_behavior]": "always_invoice",
    });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
  it("refuses another organisation's subscription and a malformed id, before asking for anything", async () => {
    sub = { ...sub, metadata: { org_id: "99999999-2222-4333-8444-555555555555" } };
    await expect(previewPlanChange({ subscriptionId: "sub_test123", priceId: "p", quantity: 1, orgId: ORG })).rejects.toThrow(/wrong_subscription/);
    await expect(previewPlanChange({ subscriptionId: "../customers", priceId: "p", quantity: 1, orgId: ORG })).rejects.toThrow(/bad_subscription/);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});

describe("quoteUpgrade", () => {
  const rpc = vi.fn();
  const supabase = { rpc } as never;
  const preview = (direction: string) => ({ data: { direction, new: { price_cents: 39900 } }, error: null });
  beforeEach(() => {
    rpc.mockReset(); rpc.mockResolvedValue(preview("upgrade"));
    adminRpc.mockImplementation(async (fn: string) => fn === "upgrade_quote_info" ? { data: { subscription: "sub_test123", status: "active", quantity: 1 }, error: null } : { data: null, error: null });
  });
  it("returns Stripe's numbers for an upgrade", async () => {
    const r = await quoteUpgrade(supabase, ORG, "business", "annual");
    expect(r).toMatchObject({ ok: true, quote: { dueTodayCents: 19999 }, newPriceCents: 39900, quantity: 1 });
    expect(rpc).toHaveBeenCalledWith("plan_change_preview", { p_org: ORG, p_plan: "business", p_interval: "annual" });
  });
  it("quotes only upgrades: a downgrade is settled on the next invoice, so there is no 'due today'", async () => {
    rpc.mockResolvedValue(preview("downgrade"));
    expect(await quoteUpgrade(supabase, ORG, "starter", "monthly")).toEqual({ ok: false, code: "not_an_upgrade" });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("rejects made-up plans and intervals, and is off without Stripe", async () => {
    expect(await quoteUpgrade(supabase, ORG, "enterprise", "annual")).toEqual({ ok: false, code: "invalid" });
    expect(await quoteUpgrade(supabase, ORG, "business", "weekly")).toEqual({ ok: false, code: "invalid" });
    delete env.STRIPE_SECRET_KEY;
    expect(await quoteUpgrade(supabase, ORG, "business", "annual")).toEqual({ ok: false, code: "unavailable" });
  });
  it("refuses when the database refuses (no billing permission) and when there is no active subscription", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Not authorised" } });
    expect(await quoteUpgrade(supabase, ORG, "business", "annual")).toEqual({ ok: false, code: "refused" });
    rpc.mockResolvedValue(preview("upgrade"));
    adminRpc.mockImplementation(async () => ({ data: { subscription: null, status: "none", quantity: 1 }, error: null }));
    expect(await quoteUpgrade(supabase, ORG, "business", "annual")).toEqual({ ok: false, code: "no_subscription" });
  });
});

describe("the typed wrappers", () => {
  const good = {
    current: { plan: "starter", name: "Essential" }, next_plan: { plan: "professional", name: "Standard", monthly_cents: 1990, annual_cents: 19900 }, can_upgrade: false, restricted: false,
    locked_features: [{ key: "operations_report", name: "Operations report", description: "Reports", unlocked_by: { plan: "professional", name: "Standard", monthly_cents: 1990, annual_cents: 19900 } }],
    usage: { limit: 30, active: 25, paused: 0, near_limit: true, at_limit: false }, requested: [],
  };
  it("getUpgradeOptions returns the contract, and null (never an error) when it cannot be read or does not match", async () => {
    expect(await getUpgradeOptions({ rpc: async () => ({ data: good, error: null }) } as never, FAC)).toEqual(good);
    expect(await getUpgradeOptions({ rpc: async () => ({ data: null, error: { message: "Not authorised" } }) } as never, FAC)).toBeNull();
    expect(await getUpgradeOptions({ rpc: async () => ({ data: { ...good, usage: "x" }, error: null }) } as never, FAC)).toBeNull();
  });
  it("requestUpgrade passes a feature key or null, rejects odd keys, and maps statuses", async () => {
    const rpc = vi.fn(async () => ({ data: { status: "recorded" }, error: null }));
    expect(await requestUpgrade({ rpc } as never, FAC, "operations_report")).toBe("recorded");
    expect(rpc).toHaveBeenCalledWith("upgrade_request_create", { p_facility: FAC, p_feature: "operations_report" });
    await requestUpgrade({ rpc } as never, FAC, null);
    expect(rpc).toHaveBeenLastCalledWith("upgrade_request_create", { p_facility: FAC, p_feature: null });
    expect(await requestUpgrade({ rpc } as never, FAC, "x'; drop table")).toBe("error");
    expect(await requestUpgrade({ rpc: async () => ({ data: { status: "something_new" }, error: null }) } as never, FAC, null)).toBe("error");
    expect(await requestUpgrade({ rpc: async () => ({ data: null, error: { message: "Not authorised" } }) } as never, FAC, null)).toBe("error");
    for (const s of ["already_requested", "rate_limited", "can_upgrade", "not_needed"]) expect(await requestUpgrade({ rpc: async () => ({ data: { status: s }, error: null }) } as never, FAC, null)).toBe(s);
  });
  it("listUpgradeRequests is empty when the caller may not see them", async () => {
    expect(await listUpgradeRequests({ rpc: async () => ({ data: null, error: { message: "Not authorised" } }) } as never, ORG)).toEqual([]);
    expect(await listUpgradeRequests({ rpc: async () => ({ data: [{ id: "1" }], error: null }) } as never, ORG)).toEqual([{ id: "1" }]);
  });
});
