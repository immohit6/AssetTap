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
  it("returns 500 when the database fails so Stripe retries", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect((await call(make(event()))).status).toBe(500);
  });
  it("rejects an oversized body", async () => {
    const big = new Request("http://x", { method: "POST", body: "x".repeat(600 * 1024), headers: { "stripe-signature": "t=1,v1=" + "0".repeat(64) } });
    expect((await call(big)).status).toBe(413);
  });
});
