import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ serverEnv: () => ({ STRIPE_SECRET_KEY: "sk_test_mock", STRIPE_API_BASE: "https://mock.invalid" }) }));
import { listSubscriptions } from "@/lib/billing/stripe";

afterEach(() => vi.unstubAllGlobals());
const sub = (id: string, extra: Record<string, unknown> = {}) => ({ id, status: "active", current_period_end: 1800000000, metadata: { org_id: `org_${id}`, plan_key: "business" }, items: { data: [{ plan: { interval: "month" } }] }, ...extra });

describe("listSubscriptions (read-only, mocked Stripe)", () => {
  it("follows pages, reduces each subscription to the compared fields, and only ever reads", async () => {
    const calls: { url: string; method?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method });
      const second = url.includes("starting_after=sub_2");
      return new Response(JSON.stringify(second ? { data: [sub("sub_3", { items: { data: [{ plan: { interval: "year" } }] } })], has_more: false } : { data: [sub("sub_1"), sub("sub_2")], has_more: true }), { status: 200 });
    }));
    const rows = await listSubscriptions();
    expect(rows.map((r) => r.id)).toEqual(["sub_1", "sub_2", "sub_3"]);
    expect(rows[0]).toMatchObject({ org_id: "org_sub_1", plan_key: "business", interval: "monthly", current_period_end: 1800000000 });
    expect(rows[2]!.interval).toBe("annual");
    expect(calls.every((c) => !c.method || c.method === "GET")).toBe(true);
  });
  it("turns a Stripe failure into an error and caps the number of rows", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    await expect(listSubscriptions()).rejects.toThrow(/Stripe 500/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [sub("a"), sub("b"), sub("c")], has_more: true }), { status: 200 })));
    expect((await listSubscriptions(2)).length).toBe(2);
  });
});
