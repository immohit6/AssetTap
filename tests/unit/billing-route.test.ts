import { beforeEach, describe, expect, it, vi } from "vitest";

const env = { STRIPE_WEBHOOK_SECRET: "whsec_test_0123456789abcdef" as string | undefined, STRIPE_ALLOW_LIVE: false };
const rpc = vi.fn();
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/notifications/owner-notices", () => ({ sendOwnerNoticesNow: vi.fn() }));

import { POST } from "@/app/api/stripe/webhook/route";
import { signStripePayload } from "@/lib/billing/webhook";

const ORG = "11111111-2222-4333-8444-555555555555";
const make = (obj: object, headers: Record<string, string> = {}) => {
  const raw = JSON.stringify(obj);
  const t = Math.floor(Date.now() / 1000);
  return new Request("http://x/api/stripe/webhook", { method: "POST", body: raw, headers: { "stripe-signature": signStripePayload(raw, env.STRIPE_WEBHOOK_SECRET ?? "x".repeat(20), t), ...headers } });
};
const event = (over: object = {}) => ({
  id: "evt_1", type: "customer.subscription.updated", created: 1_800_000_000, livemode: false,
  data: { object: { id: "sub_1", customer: "cus_1", status: "active", metadata: { org_id: ORG, plan_key: "starter" } } }, ...over,
});
const call = (r: Request) => POST(r as never);

beforeEach(() => { rpc.mockReset(); env.STRIPE_WEBHOOK_SECRET = "whsec_test_0123456789abcdef"; env.STRIPE_ALLOW_LIVE = false; });

describe("stripe webhook route", () => {
  it("does not exist without a signing secret", async () => {
    env.STRIPE_WEBHOOK_SECRET = undefined;
    expect((await call(make(event()))).status).toBe(404);
  });
  it("refuses a bad or missing signature and never touches the database", async () => {
    const r = new Request("http://x", { method: "POST", body: JSON.stringify(event()), headers: { "stripe-signature": "t=1,v1=" + "0".repeat(64) } });
    expect((await call(r)).status).toBe(400);
    expect((await call(new Request("http://x", { method: "POST", body: "{}" }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("refuses live events until live billing is approved", async () => {
    expect((await call(make(event({ livemode: true })))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("acknowledges events it does not act on without writing", async () => {
    const res = await call(make(event({ type: "invoice.paid" })));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ignored: true });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("applies a valid subscription event through the database function", async () => {
    rpc.mockResolvedValue({ data: "applied", error: null });
    const res = await call(make(event()));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("apply_billing_event", expect.objectContaining({ p_event_id: "evt_1", p_org: ORG, p_plan: "starter", p_status: "active" }));
  });
  describe("plan versions (prices made in the operator portal)", () => {
    const priced = (price: string, plan_key = "starter") => event({ data: { object: { id: "sub_1", customer: "cus_1", status: "active", metadata: { org_id: ORG, plan_key }, items: { data: [{ price: { id: price }, plan: { interval: "month" } }] } } } });
    const dbBehaviour = (outcome: string) => rpc.mockImplementation(async (fn: string) => {
      if (fn === "plan_for_stripe_price") return { data: { plan_key: "business", version: 2 }, error: null };
      if (fn === "apply_billing_event") return { data: outcome, error: null };
      return { data: true, error: null };
    });
    it("takes the plan from the price we created (not the event's own metadata) and remembers the version it started on", async () => {
      dbBehaviour("applied");
      expect((await call(make(priced("price_portal_business")))).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith("apply_billing_event", expect.objectContaining({ p_plan: "business" }));   // metadata said starter
      expect(rpc).toHaveBeenCalledWith("stamp_plan_version", { p_org: ORG, p_price_id: "price_portal_business" });
    });
    it("does not stamp a version for a duplicate or ignored event", async () => {
      dbBehaviour("duplicate");
      await call(make(priced("price_portal_business")));
      expect(rpc.mock.calls.map((c) => c[0])).not.toContain("stamp_plan_version");
    });
    it("does not stamp a version for a price that is not one of ours", async () => {
      rpc.mockImplementation(async (fn: string) => (fn === "apply_billing_event" ? { data: "applied", error: null } : { data: null, error: null }));
      expect((await call(make(priced("price_something_else")))).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith("apply_billing_event", expect.objectContaining({ p_plan: "starter" }));   // falls back to the metadata we set
      expect(rpc.mock.calls.map((c) => c[0])).not.toContain("stamp_plan_version");
    });
  });
  describe("money events for the revenue view", () => {
    const money = (type: string, object: Record<string, unknown>) => event({ id: "evt_m1", type, data: { object } });
    const paid = { id: "in_abc123", amount_paid: 2189, amount_due: 2189, currency: "aud", customer: "cus_1", parent: { subscription_details: { metadata: { org_id: ORG } } } };
    it("records a paid invoice, a failed payment and a refund, then keeps the usual notice", async () => {
      rpc.mockResolvedValue({ data: "recorded", error: null });
      await call(make(money("invoice.payment_succeeded", paid)));
      await call(make(money("invoice.payment_failed", paid)));
      await call(make(money("charge.refunded", { id: "ch_abc123", amount_refunded: 500, currency: "aud", customer: "cus_1" })));
      const calls = rpc.mock.calls.filter((c) => c[0] === "record_billing_payment").map((c) => c[1]);
      expect(calls).toHaveLength(3);
      expect(calls[0]).toMatchObject({ p_kind: "payment", p_org: ORG, p_amount: 2189, p_ref: "in_abc123", p_currency: "aud", p_livemode: false });
      expect(calls[1]).toMatchObject({ p_kind: "failed", p_amount: 2189 });
      expect(calls[2]).toMatchObject({ p_kind: "refund", p_org: null, p_customer: "cus_1", p_amount: 500, p_ref: "ch_abc123" });
      expect(rpc.mock.calls.filter((c) => c[0] === "record_billing_notice")).toHaveLength(3);
    });
    it("ignores events with a bad amount, currency or id", async () => {
      rpc.mockResolvedValue({ data: "recorded", error: null });
      for (const bad of [{ ...paid, amount_paid: -5 }, { ...paid, amount_paid: 1.5 }, { ...paid, amount_paid: "10" }, { ...paid, currency: "dollars" }, { ...paid, id: "x_1" }])
        await call(make(money("invoice.payment_succeeded", bad)));
      expect(rpc.mock.calls.map((c) => c[0])).not.toContain("record_billing_payment");
    });
    it("asks Stripe to retry when the database fails, but not on a refusal from the database itself", async () => {
      rpc.mockImplementation(async (fn: string) => (fn === "record_billing_payment" ? { data: null, error: { message: "boom", code: "57P01" } } : { data: "recorded", error: null }));
      expect((await call(make(money("invoice.payment_succeeded", paid)))).status).toBe(500);
      rpc.mockImplementation(async (fn: string) => (fn === "record_billing_payment" ? { data: null, error: { message: "Bad amount", code: "P0001" } } : { data: "recorded", error: null }));
      expect((await call(make(money("invoice.payment_succeeded", paid)))).status).toBe(200);
    });
  });

  describe("promotion redemptions from a completed checkout", () => {
    const PROMO = "99999999-2222-4333-8444-555555555555";
    const session = (over: Record<string, unknown> = {}) => event({ type: "checkout.session.completed", data: { object: { id: "cs_test_abc123", payment_status: "paid", metadata: { org_id: ORG, promotion_id: PROMO }, client_reference_id: ORG, ...over } } });
    it("records the use once the checkout is paid, then keeps the usual notice", async () => {
      rpc.mockResolvedValue({ data: "recorded", error: null });
      expect((await call(make(session()))).status).toBe(200);
      expect(rpc).toHaveBeenCalledWith("record_promotion_redemption", { p_promotion: PROMO, p_org: ORG, p_session: "cs_test_abc123" });
      expect(rpc).toHaveBeenCalledWith("record_billing_notice", expect.objectContaining({ p_type: "checkout.session.completed" }));
    });
    it("ignores an unpaid session, a session with no promotion, and ids that are not well-formed", async () => {
      rpc.mockResolvedValue({ data: "recorded", error: null });
      await call(make(session({ payment_status: "unpaid" })));
      await call(make(session({ metadata: { org_id: ORG } })));
      await call(make(session({ metadata: { org_id: ORG, promotion_id: "not-a-uuid" } })));
      await call(make(session({ id: "sess_nope" })));
      expect(rpc.mock.calls.map((c) => c[0])).not.toContain("record_promotion_redemption");
    });
    it("asks Stripe to retry when the database fails, but not when the database itself refuses the redemption", async () => {
      rpc.mockImplementation(async (fn: string) => (fn === "record_promotion_redemption" ? { data: null, error: { message: "boom", code: "57P01" } } : { data: "recorded", error: null }));
      expect((await call(make(session()))).status).toBe(500);
      rpc.mockImplementation(async (fn: string) => (fn === "record_promotion_redemption" ? { data: null, error: { message: "Unknown promotion", code: "P0001" } } : { data: "recorded", error: null }));
      expect((await call(make(session()))).status).toBe(200);
    });
  });
  it("returns 500 when the database fails so Stripe retries", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect((await call(make(event()))).status).toBe(500);
  });
  it("rejects an oversized body", async () => {
    const big = new Request("http://x", { method: "POST", body: "x".repeat(600 * 1024), headers: { "stripe-signature": "t=1,v1=" + "0".repeat(64) } });
    expect((await call(big)).status).toBe(413);
  });
});
