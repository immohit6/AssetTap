import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, unknown> = {};
const adminRpc = vi.fn();
const send = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: adminRpc }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/notifications/sender", () => ({ configuredSender: () => ({ send }) }));

import { updateSubscriptionPlan } from "@/lib/billing/stripe";
import { changePlan } from "@/lib/billing/plan-change";
import { renderOwnerNotice, type OwnerNotice } from "@/lib/notifications/owner-notices";

const ORG = "11111111-2222-4333-8444-555555555555";
const KEEP = "aaaaaaaa-2222-4333-8444-555555555555";
const PRICES = {
  STRIPE_PRICE_STARTER_MONTHLY: "price_ess_m", STRIPE_PRICE_STARTER_ANNUAL: "price_ess_y",
  STRIPE_PRICE_PROFESSIONAL_MONTHLY: "price_std_m", STRIPE_PRICE_PROFESSIONAL_ANNUAL: "price_std_y",
  STRIPE_PRICE_BUSINESS_MONTHLY: "price_plus_m", STRIPE_PRICE_BUSINESS_ANNUAL: "price_plus_y",
};
type Call = { url: string; method: string; body: URLSearchParams; headers: Record<string, string> };
let calls: Call[] = [];
let subscription: Record<string, unknown> = {};
let failPost = false;
let direction = "downgrade";

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", APP_URL: "https://app.example", ...PRICES });
  calls = []; failPost = false; adminRpc.mockReset(); send.mockReset();
  subscription = { id: "sub_test123", metadata: { org_id: ORG, plan_key: "business" }, items: { data: [{ id: "si_1" }] } };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: new URLSearchParams(String(init?.body ?? "")), headers: (init?.headers ?? {}) as Record<string, string> });
    if ((init?.method ?? "GET") === "GET") return new Response(JSON.stringify(subscription), { status: 200 });
    if (failPost) return new Response(JSON.stringify({ error: { code: "resource_missing" } }), { status: 400 });
    return new Response(JSON.stringify({ id: "sub_test123", status: "active" }), { status: 200 });
  }));
});

describe("Stripe subscription plan change (test mode)", () => {
  it("moves the one subscription item to the new price, with proration and our metadata", async () => {
    const r = await updateSubscriptionPlan({ subscriptionId: "sub_test123", priceId: "price_ess_m", planKey: "starter", interval: "monthly", quantity: 2, orgId: ORG, idempotencyKey: "k1" });
    expect(r.status).toBe("active");
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("https://api.stripe.com/v1/subscriptions/sub_test123");
    expect(Object.fromEntries(post.body)).toMatchObject({ "items[0][id]": "si_1", "items[0][price]": "price_ess_m", "items[0][quantity]": "2",
      proration_behavior: "create_prorations", "metadata[org_id]": ORG, "metadata[plan_key]": "starter", "metadata[interval]": "monthly" });
    expect(post.headers["Idempotency-Key"]).toBe("k1");
  });
  it("refuses to touch a subscription that belongs to another organisation", async () => {
    subscription = { ...subscription, metadata: { org_id: "99999999-2222-4333-8444-555555555555" } };
    await expect(updateSubscriptionPlan({ subscriptionId: "sub_test123", priceId: "price_ess_m", planKey: "starter", interval: "monthly", quantity: 1, orgId: ORG, idempotencyKey: "k" })).rejects.toThrow(/wrong_subscription/);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});

describe("changePlan", () => {
  const userRpc = vi.fn();
  const supabase = { rpc: userRpc } as never;
  beforeEach(() => {
    userRpc.mockReset();
    // the request id, and (for the direction of the change) the preview
    direction = "downgrade";
    userRpc.mockImplementation(async (fn: string) => fn === "plan_change_preview"
      ? { data: { direction }, error: null }
      : { data: "bbbbbbbb-2222-4333-8444-555555555555", error: null });
    adminRpc.mockImplementation(async (fn: string) => {
      if (fn === "plan_change_request_info") return { data: { org_id: ORG, subscription: "sub_test123", quantity: 1, open: true }, error: null };
      if (fn === "claim_owner_notices") return { data: [], error: null };
      if (fn === "stripe_price_ids") return { data: null, error: null };   // no published version in the database: the original settings apply
      return { data: { ok: true }, error: null };
    });
  });

  it("records the request, changes Stripe, then applies it here and sends the owner e-mail", async () => {
    expect(await changePlan(supabase, ORG, "starter", "monthly", [KEEP], "Budget")).toEqual({ ok: true });
    expect(userRpc).toHaveBeenCalledWith("plan_change_request", { p_org: ORG, p_plan: "starter", p_interval: "monthly", p_keep: [KEEP], p_reason: "Budget" });
    // price lookups (`stripe_price_ids`, one per plan, falling back to settings) are not part of the change itself
    expect(adminRpc.mock.calls.map((c) => c[0]).filter((n) => n !== "stripe_price_ids")).toEqual(["plan_change_request_info", "plan_change_apply", "claim_owner_notices"]);
  });

  it("an upgrade is charged now and refused if the payment fails; a downgrade or same-level change is settled on the next invoice", async () => {
    for (const [d, now] of [["upgrade", true], ["downgrade", false], ["change", false]] as const) {
      calls = []; direction = d;
      expect(await changePlan(supabase, ORG, "starter", "monthly", [KEEP], "Budget")).toEqual({ ok: true });
      const body = Object.fromEntries(calls.find((c) => c.method === "POST")!.body);
      expect(body.proration_behavior, d).toBe(now ? "always_invoice" : "create_prorations");
      expect(body.payment_behavior, d).toBe(now ? "error_if_incomplete" : undefined);
    }
  });

  it("a declined card on an upgrade changes nothing here: the plan is not unlocked and no history is written", async () => {
    direction = "upgrade"; failPost = true;
    expect(await changePlan(supabase, ORG, "business", "annual", [], null)).toEqual({ ok: false, code: "provider_error" });
    expect(adminRpc.mock.calls.map((c) => c[0])).not.toContain("plan_change_apply");
  });

  it("does nothing at Stripe when the direction of the change cannot be worked out", async () => {
    userRpc.mockImplementation(async (fn: string) => fn === "plan_change_preview" ? { data: null, error: { message: "boom" } } : { data: "bbbbbbbb-2222-4333-8444-555555555555", error: null });
    expect(await changePlan(supabase, ORG, "business", "annual", [], null)).toEqual({ ok: false, code: "server_error" });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("changes nothing here when Stripe refuses", async () => {
    failPost = true;
    expect(await changePlan(supabase, ORG, "starter", "monthly", [], "Budget")).toEqual({ ok: false, code: "provider_error" });
    expect(adminRpc.mock.calls.map((c) => c[0])).not.toContain("plan_change_apply");
  });

  it("is off without Stripe configured, and never uses live keys without approval", async () => {
    delete env.STRIPE_SECRET_KEY;
    expect(await changePlan(supabase, ORG, "starter", "monthly", [], null)).toEqual({ ok: false, code: "unavailable" });
    env.STRIPE_SECRET_KEY = "sk_live_x";
    expect(await changePlan(supabase, ORG, "starter", "monthly", [], null)).toEqual({ ok: false, code: "unavailable" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a made-up plan or item id before anything happens", async () => {
    expect(await changePlan(supabase, ORG, "enterprise", "monthly", [], null)).toEqual({ ok: false, code: "invalid" });
    expect(await changePlan(supabase, ORG, "starter", "weekly", [], null)).toEqual({ ok: false, code: "invalid" });
    expect(await changePlan(supabase, ORG, "starter", "monthly", ["'; drop table"], null)).toEqual({ ok: false, code: "invalid" });
    expect(userRpc).not.toHaveBeenCalled();
  });

  it("passes on the database's own explanation (e.g. reason required), and nothing else", async () => {
    userRpc.mockResolvedValueOnce({ data: null, error: { message: "Please tell us why you are moving to a smaller plan" } });
    expect(await changePlan(supabase, ORG, "starter", "monthly", [], null)).toMatchObject({ ok: false, code: "refused", message: /why you are moving/ });
    userRpc.mockResolvedValueOnce({ data: null, error: { message: 'relation "x" does not exist' } });
    expect(await changePlan(supabase, ORG, "starter", "monthly", [], null)).toEqual({ ok: false, code: "refused", message: undefined });
  });
});

describe("owner e-mail", () => {
  const n: OwnerNotice = {
    id: "1", email: "owner@example.test", org_name: "Rose Care", old_plan: "Plus", new_plan: "Essential", old_interval: "monthly", new_interval: "monthly",
    direction: "downgrade", old_price_cents: 3990, new_price_cents: 990, quantity: 2, monthly_revenue_change_cents: -6000,
    effective_at: "2026-12-07T01:00:00Z", source: "in_app", requester_email: "sarah@rose.example", reason: "Budget cut\r\nBcc: x",
    affected: { facilities: [{ name: "Rose House", limit: 10, paused: [{ id: "a", name: "Phone 12" }], reactivated: [], paused_but_out: [{ id: "a", name: "Phone 12" }] }] },
  };
  it("has the facility, manager, plans, prices, revenue change, date, affected items and reason", () => {
    const m = renderOwnerNotice(n, "https://app.example");
    expect(m.to).toBe("owner@example.test");
    expect(m.subject).toBe("Plan downgrade: Rose Care, Plus to Essential");
    for (const s of ["Rose House", "sarah@rose.example", "$39.90", "$9.90", "-$60.00 per month", "2026-12-07 01:00 UTC", "Paused: 1 (Phone 12)", "Still out and to be returned: Phone 12", "Reason given: Budget cut Bcc: x"]) {
      expect(m.text).toContain(s);
    }
    expect(m.subject).not.toMatch(/[\r\n]/);
  });
});
