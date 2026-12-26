import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
const logged = vi.fn();
vi.mock("@/lib/log", () => ({ logServerError: (...a: unknown[]) => logged(...a) }));
vi.mock("@/lib/billing/pricing", () => ({ keyIsLive: () => false }));

const { FakeStripeError, createPrice, createProduct } = vi.hoisted(() => ({
  FakeStripeError: class extends Error { constructor(readonly code: string, readonly status = 400) { super(code); } },
  createPrice: vi.fn(), createProduct: vi.fn(),
}));
vi.mock("@/lib/billing/stripe", () => ({
  StripeError: FakeStripeError, createPrice: (...a: unknown[]) => createPrice(...a), createProduct: (...a: unknown[]) => createProduct(...a),
  createCoupon: vi.fn(), createPromotionCode: vi.fn(), deactivatePromotionCode: vi.fn(), updateSubscriptionPlan: vi.fn(),
}));

type Reply = { data?: unknown; error?: { message: string } | null };
const calls: { fn: string; args: Record<string, unknown> }[] = [];
const replies: Record<string, Reply> = {};
const rpc = vi.fn(async (fn: string, args: Record<string, unknown> = {}) => { calls.push({ fn, args }); return { data: null, error: null, ...(replies[fn] ?? {}) }; });
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
const adminCalls: string[] = [];
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: async (fn: string) => { adminCalls.push(fn); return { data: fn === "stripe_product_for" ? "prod_1" : null, error: null }; } }) }));

import { createPromotionAction, savePlanPriceAction } from "@/app/platform/(console)/pricing/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const BASE = { plan: "starter", display_name: "Essential", monthly: "29", annual: "290", setup: "99", max_assets: "", note: "", when: "", intent: "publish" };
const run = async (o: Record<string, string>) => { try { await savePlanPriceAction(form({ ...BASE, ...o })); return "no redirect"; } catch (e) { return decodeURIComponent((e as Error).message.replace("REDIRECT:", "")); } };
const names = () => calls.map((c) => c.fn);

beforeEach(() => {
  calls.length = 0; adminCalls.length = 0; logged.mockReset(); createPrice.mockReset(); createProduct.mockReset();
  for (const k of Object.keys(replies)) delete replies[k];
  replies.platform_plan_version_save = { data: 3 };
  replies.platform_plan_version_stripe_needs = { data: { display_name: "Essential", prices: [
    { kind: "recurring", interval: "monthly", amount_cents: 2900 }, { kind: "recurring", interval: "annual", amount_cents: 29000 }, { kind: "setup", interval: "once", amount_cents: 9900 }] } };
  replies.platform_plan_version_publish = { data: "published" };
  createPrice.mockResolvedValue({ id: "price_1", livemode: false });
});

describe("one button: save, create the Stripe test prices, publish", () => {
  it("runs the three checked steps in order, in test mode, and says when the website shows it", async () => {
    const out = await run({});
    expect(out).toMatch(/^\/platform\/pricing\?ok=Published\. The website shows the new price within about 10 seconds/);
    expect(names()).toEqual(["platform_plan_version_save", "platform_plan_version_stripe_needs", "platform_plan_version_publish"]);
    expect(calls[0]!.args).toMatchObject({ p_plan: "starter", p_display_name: "Essential", p_monthly: 2900, p_annual: 29000, p_setup: 9900, p_max_assets: null });
    expect(createPrice).toHaveBeenCalledTimes(3);
    expect(calls[2]!.args).toMatchObject({ p_plan: "starter", p_version: 3, p_effective_from: null, p_livemode: false, p_reason: "Price update from the pricing page" });
  });
  it("saves only, and changes nothing for customers, when asked for a draft", async () => {
    const out = await run({ intent: "draft", when: "2027-02-01" });
    expect(out).toMatch(/Draft saved\. It is private/);
    expect(names()).toEqual(["platform_plan_version_save"]);
    expect(createPrice).not.toHaveBeenCalled();
  });
  it("uses the note as the reason when it is long enough, and a later start date schedules it (Sydney time)", async () => {
    replies.platform_plan_version_publish = { data: "scheduled" };
    const out = await run({ note: "Annual price review", when: "2027-02-01" });
    expect(out).toMatch(/Scheduled\./);
    expect(calls[2]!.args).toMatchObject({ p_effective_from: "2027-01-31T14:00:00.000Z", p_reason: "Annual price review" });
    await run({ note: "ab" });
    expect(calls.at(-1)!.args).toMatchObject({ p_reason: "Price update from the pricing page" });   // too short to be a reason: the default is used
  });
  it("only ever works on the three paid plans, with a known action", async () => {
    for (const plan of ["enterprise", "pilot", "STARTER", "", "starter; drop table plans"]) expect(await run({ plan }), plan).toMatch(/Check the plan/);
    expect(await run({ intent: "launch-rockets" })).toMatch(/Check the plan/);
    expect(calls).toEqual([]);
  });
  it("refuses bad money or a bad date before anything is saved", async () => {
    for (const bad of [{ monthly: "abc" }, { annual: "-5" }, { setup: "1.234" }, { monthly: "" }] as Record<string, string>[]) expect(await run(bad), JSON.stringify(bad)).toMatch(/dollars and cents/);
    expect(await run({ when: "next tuesday" })).toMatch(/start date/);
    expect(calls).toEqual([]);
  });
  it("a refused save stops everything, and a database message the owner can act on is shown", async () => {
    replies.platform_plan_version_save = { error: { message: "A version is already scheduled for this plan. Discard it first." } };
    expect(await run({})).toMatch(/already scheduled/);
    replies.platform_plan_version_save = { error: { message: "relation \"secret\" does not exist" } };
    const out = await run({}); expect(out).toMatch(/Something went wrong/); expect(out).not.toMatch(/secret/);
    expect(names().filter((n) => n !== "platform_plan_version_save")).toEqual([]);
  });
  it("sends the owner to re-enter the authenticator code, and publishes nothing", async () => {
    replies.platform_plan_version_save = { error: { message: "Enter your authenticator code again to do this" } };
    expect(await run({})).toBe("/platform/mfa?reauth=1&next=/platform/pricing");
    replies.platform_plan_version_save = { data: 3 };
    replies.platform_plan_version_stripe_needs = { error: { message: "Enter your authenticator code again to do this" } };
    calls.length = 0;
    expect(await run({})).toBe("/platform/mfa?reauth=1&next=/platform/pricing");
    expect(names()).not.toContain("platform_plan_version_publish");
  });
  it("if Stripe fails, the draft is kept, nothing is published and the owner is told so", async () => {
    createPrice.mockRejectedValue(new FakeStripeError("api_error", 500));
    const out = await run({});
    expect(out).toMatch(/Your draft is saved but NOT published/);
    expect(out).not.toMatch(/api_error|500/);
    expect(names()).not.toContain("platform_plan_version_publish");
    expect(logged).toHaveBeenCalled();
  });
  it("never creates a live-mode price", async () => {
    createPrice.mockRejectedValue(new FakeStripeError("test_mode_only"));
    expect(await run({})).toMatch(/only created with a Stripe test key/);
    expect(names()).not.toContain("platform_plan_version_publish");
  });
  it("if the database refuses to publish, the draft stays and the reason is shown", async () => {
    replies.platform_plan_version_publish = { error: { message: "Create the Stripe prices for this version first." } };
    expect(await run({})).toMatch(/saved but NOT published\. Create the Stripe prices/);
  });
  it("pressing Publish twice is harmless: the second one is refused by the database, not double-applied", async () => {
    replies.platform_plan_version_publish = { error: { message: "Only a draft can be published." } };
    expect(await run({})).toMatch(/NOT published\. Only a draft can be published/);
  });
});

describe("discount codes: fewer fields are enough", () => {
  const create = async (o: Record<string, string>) => { try { await createPromotionAction(form({ kind: "percent", amount: "20", applies_to: "recurring", duration: "once", ...o })); return "no redirect"; } catch (e) { return decodeURIComponent((e as Error).message.replace("REDIRECT:", "")); } };
  it("a code, a type, an amount and what it applies to is enough: the name is the code and the reason is filled in", async () => {
    replies.platform_promotion_create = { data: "11111111-2222-4333-8444-555555555555" };
    replies.platform_promotion_needs = { error: { message: "nope" } };   // Stripe step is not what this test is about
    await create({ code: "LAUNCH20" });
    const c = calls.find((x) => x.fn === "platform_promotion_create")!;
    expect(c.args).toMatchObject({ p_code: "LAUNCH20", p_name: "LAUNCH20", p_kind: "percent", p_percent: 20, p_applies_to: "recurring", p_duration: "once", p_reason: "Created from the pricing page" });
  });
  it("what the owner typed is kept, and bad input is still refused", async () => {
    replies.platform_promotion_create = { data: "11111111-2222-4333-8444-555555555555" };
    replies.platform_promotion_needs = { error: { message: "nope" } };
    await create({ code: "VIP", name: "VIP offer", reason: "Agreed on the phone" });
    expect(calls.find((x) => x.fn === "platform_promotion_create")!.args).toMatchObject({ p_name: "VIP offer", p_reason: "Agreed on the phone" });
    calls.length = 0;
    expect(await create({ code: "xx" })).toMatch(/Check the code/);
    expect(await create({ code: "LAUNCH20", amount: "abc" })).toMatch(/whole percentage/);
    expect(calls).toEqual([]);
  });
});
