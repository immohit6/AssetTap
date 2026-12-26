import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
const logged = vi.fn();
vi.mock("@/lib/log", () => ({ logServerError: (...a: unknown[]) => logged(...a) }));
vi.mock("@/lib/billing/pricing", () => ({ keyIsLive: () => false }));
vi.mock("@/lib/billing/stripe", () => ({ StripeError: class extends Error {}, createPrice: vi.fn(), createProduct: vi.fn(), createCoupon: vi.fn(), createPromotionCode: vi.fn(), deactivatePromotionCode: vi.fn(), updateSubscriptionPlan: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: async () => ({ data: null, error: null }) }) }));

type Reply = { data?: unknown; error?: { message: string } | null };
const calls: { fn: string; args: Record<string, unknown> }[] = [];
let reply: Reply = {};
const rpc = vi.fn(async (fn: string, args: Record<string, unknown> = {}) => { calls.push({ fn, args }); return { data: null, error: null, ...reply }; });
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

import { setPlanOnSaleAction } from "@/app/platform/(console)/pricing/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const run = async (o: Record<string, string>) => { try { await setPlanOnSaleAction(form(o)); return "no redirect"; } catch (e) { return decodeURIComponent((e as Error).message.replace("REDIRECT:", "")); } };

beforeEach(() => { calls.length = 0; reply = {}; logged.mockClear(); });

describe("switching a plan off or on from the pricing page", () => {
  it("asks the database to switch it off, with a reason filled in, and says what happens", async () => {
    const out = await run({ plan: "business", on: "false" });
    expect(calls).toEqual([{ fn: "platform_plan_set_on_sale", args: { p_plan: "business", p_on_sale: false, p_reason: "Plan switched off from the pricing page" } }]);
    expect(out).toContain("/platform/pricing?ok=");
    expect(out).toContain("Switched off");
    expect(out).toContain("Customers already on it keep it");
  });
  it("switches it back on", async () => {
    const out = await run({ plan: "professional", on: "true" });
    expect(calls[0]).toMatchObject({ fn: "platform_plan_set_on_sale", args: { p_plan: "professional", p_on_sale: true } });
    expect(out).toContain("Switched on");
  });
  it("refuses anything that is not one of the three public plans, or not exactly on or off, before asking the database", async () => {
    for (const bad of [{ plan: "pilot", on: "false" }, { plan: "enterprise", on: "false" }, { plan: "", on: "false" }, { plan: "business", on: "maybe" }, { plan: "business", on: "" }, { on: "false" }, { plan: "business" }]) {
      expect(await run(bad as Record<string, string>)).toContain("Choose a plan and on or off.");
    }
    expect(calls).toHaveLength(0);
  });
  it("sends the owner to enter their authenticator code again, and back to this page", async () => {
    reply = { error: { message: "Enter your authenticator code again to do this" } };
    expect(await run({ plan: "business", on: "false" })).toBe("/platform/mfa?reauth=1&next=/platform/pricing");
  });
  it("says plainly that the last plan on sale cannot be switched off", async () => {
    reply = { error: { message: "At least one plan must stay on sale" } };
    expect(await run({ plan: "starter", on: "false" })).toContain("At least one plan must stay on sale");
  });
  it("never shows a raw database error: it logs it and shows a generic message", async () => {
    reply = { error: { message: 'relation "plans" does not exist (internal detail)' } };
    const out = await run({ plan: "starter", on: "false" });
    expect(out).toContain("Something went wrong. Please try again.");
    expect(out).not.toContain("internal detail");
    expect(logged).toHaveBeenCalledWith("plan_on_sale_failed", expect.anything());
  });
});
