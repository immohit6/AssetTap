import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, unknown> = {};
const rpc = vi.fn();
let lockFree = true;
let freshState = "payment_required";
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: (fn: string, ...a: unknown[]) => (fn === "stripe_price_ids" ? Promise.resolve({ data: null, error: null }) : fn === "billing_lock_acquire" ? Promise.resolve({ data: lockFree ? "11111111-0000-4000-8000-000000000001" : null, error: null }) : fn === "billing_lock_release" ? Promise.resolve({ data: null, error: null }) : rpc(fn, ...a)) }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
let legal: { ok: boolean; required: boolean; missing: string[] } = { ok: true, required: false, missing: [] };
const recordAcceptance = vi.fn(async () => true);
vi.mock("@/lib/legal", () => ({ legalStatus: async () => legal, recordLegalAcceptance: (...a: unknown[]) => (recordAcceptance as (...x: unknown[]) => Promise<boolean>)(...a) }));
vi.mock("server-only", () => ({}));
let sale: boolean | null = true;   // is the plan on sale? (null: the list could not be read)
vi.mock("@/lib/billing/catalogue", () => ({ planOnSale: async () => sale }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(f: T) => f }));

import { startCheckout, type Owner } from "@/lib/billing/checkout";
import { isApiCode } from "@/lib/billing/api";

const ORG = "11111111-2222-4333-8444-555555555555";
const PROMO = "99999999-2222-4333-8444-555555555555";
const owner = { supabase: { rpc: async () => ({ data: { state: freshState }, error: null }) } as never, userId: "u1", orgId: ORG, status: { state: "payment_required", setup_fee_due: false, facilities: [{ id: "f" }] } } as unknown as Owner;
const sent: Record<string, string>[] = [];

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", APP_URL: "https://app.example.test", STRIPE_ALLOW_LIVE: false,
    STRIPE_PRICE_STARTER_MONTHLY: "price_sm", STRIPE_PRICE_STARTER_ANNUAL: "price_sa", STRIPE_PRICE_PROFESSIONAL_MONTHLY: "price_pm", STRIPE_PRICE_PROFESSIONAL_ANNUAL: "price_pa",
    STRIPE_PRICE_BUSINESS_MONTHLY: "price_bm", STRIPE_PRICE_BUSINESS_ANNUAL: "price_ba" });
  sale = true; lockFree = true; freshState = "payment_required"; rpc.mockReset(); sent.length = 0; legal = { ok: true, required: false, missing: [] }; recordAcceptance.mockClear(); recordAcceptance.mockResolvedValue(true);
  rpc.mockImplementation(async (fn: string) => (fn === "open_checkout_sessions" ? { data: [], error: null } : fn === "promotion_check" ? { data: { ok: true, promotion_id: PROMO, stripe_promotion_code_id: "promo_abc123", applies_to: "recurring" }, error: null } : { data: null, error: null }));
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => { sent.push(Object.fromEntries(new URLSearchParams(init.body))); return { ok: true, status: 200, json: async () => ({ id: "cs_test_1234", url: "https://checkout.stripe.test/c/1" }) }; }));
});

describe("two checkouts at once (audit finding 5)", () => {
  it("refuses a second checkout while another is being made for the same customer, and creates nothing", async () => {
    lockFree = false;
    expect(await startCheckout(owner, "starter", "monthly")).toEqual({ ok: false, code: "busy" });
    expect(sent).toHaveLength(0);
    expect(rpc).not.toHaveBeenCalledWith("open_checkout_sessions", expect.anything());
  });
  it("asks the database again once it has the lock: if the other tab already finished and paid, no second checkout is made", async () => {
    freshState = "active";
    expect(await startCheckout(owner, "starter", "monthly")).toEqual({ ok: false, code: "already_subscribed" });
    expect(sent).toHaveLength(0);
  });
  it("the busy code is a known, plainly worded API error", () => {
    expect(isApiCode("busy")).toBe(true);
  });
});

describe("a plan the owner has switched off", () => {
  it("cannot be bought: nothing is created, no checkout link is made, and the customer is told to choose another plan", async () => {
    sale = false;
    expect(await startCheckout(owner, "business", "annual")).toEqual({ ok: false, code: "plan_unavailable" });
    expect(sent).toHaveLength(0);
    expect(rpc).not.toHaveBeenCalledWith("open_checkout_sessions", expect.anything());
    expect(rpc).not.toHaveBeenCalledWith("record_billing_checkout", expect.anything());
  });
  it("sells nothing, rather than guessing, when the list of plans on sale cannot be read", async () => {
    sale = null;
    expect(await startCheckout(owner, "starter", "monthly")).toEqual({ ok: false, code: "checkout_unavailable" });
    expect(sent).toHaveLength(0);
  });
  it("leaves the other plans alone, and is a known, plainly worded error", async () => {
    expect(await startCheckout(owner, "starter", "monthly")).toMatchObject({ ok: true });
    expect(isApiCode("plan_unavailable")).toBe(true);
  });
});

describe("checkout with a promotion code", () => {
  it("applies a code the database approved, tags the session with it, and no longer opens Stripe's own code box", async () => {
    expect(await startCheckout(owner, "starter", "monthly", " welcome10 ")).toMatchObject({ ok: true });
    expect(rpc).toHaveBeenCalledWith("promotion_check", { p_org: ORG, p_code: "welcome10", p_plan: "starter" });
    expect(sent[0]).toMatchObject({ "discounts[0][promotion_code]": "promo_abc123", "metadata[promotion_id]": PROMO, "subscription_data[metadata][promotion_id]": PROMO });
    expect(sent[0]).not.toHaveProperty("allow_promotion_codes");
  });
  it("with no code, makes a plain checkout and never asks the database about a code", async () => {
    for (const none of [undefined, null, "", "   "]) { rpc.mockClear(); sent.length = 0; expect(await startCheckout(owner, "starter", "monthly", none)).toMatchObject({ ok: true }); expect(rpc).not.toHaveBeenCalledWith("promotion_check", expect.anything()); expect(sent[0]).not.toHaveProperty("discounts[0][promotion_code]"); expect(sent[0]).not.toHaveProperty("allow_promotion_codes"); }
  });
  it("refuses with a plain reason and creates no Stripe session when the code is not allowed", async () => {
    const why: [string, string][] = [["not_valid", "code_invalid"], ["expired", "code_expired"], ["used_up", "code_unavailable"], ["already_used", "code_unavailable"], ["wrong_plan", "code_wrong_plan"], ["something_new", "code_invalid"]];
    for (const [reason, code] of why) {
      rpc.mockImplementation(async (fn: string) => (fn === "promotion_check" ? { data: { ok: false, reason }, error: null } : { data: [], error: null }));
      expect(await startCheckout(owner, "starter", "monthly", "SOMECODE")).toEqual({ ok: false, code });
      expect(isApiCode(code)).toBe(true);
    }
    expect(sent).toHaveLength(0);
  });
  it("refuses an over-long code without asking the database, and a database failure is a server error, not a free pass", async () => {
    expect(await startCheckout(owner, "starter", "monthly", "X".repeat(31))).toEqual({ ok: false, code: "code_invalid" });
    expect(rpc).not.toHaveBeenCalledWith("promotion_check", expect.anything());
    rpc.mockImplementation(async (fn: string) => (fn === "promotion_check" ? { data: null, error: { message: "down" } } : { data: [], error: null }));
    expect(await startCheckout(owner, "starter", "monthly", "SOMECODE")).toEqual({ ok: false, code: "server_error" });
    expect(sent).toHaveLength(0);
  });
  it("an approval without Stripe ids is treated as not valid", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "promotion_check" ? { data: { ok: true, promotion_id: PROMO }, error: null } : { data: [], error: null }));
    expect(await startCheckout(owner, "starter", "monthly", "SOMECODE")).toEqual({ ok: false, code: "code_invalid" });
  });
});

// Audit finding 18: the approved legal versions must be accepted, and recorded server-side, before the first payment.
describe("legal acceptance before payment (audit finding 18)", () => {
  it("changes nothing while the owner has published no versions", async () => {
    expect(await startCheckout(owner, "starter", "monthly")).toMatchObject({ ok: true });
    expect(recordAcceptance).not.toHaveBeenCalled();
  });
  it("refuses, and creates no Stripe session, when versions are in force and not accepted", async () => {
    legal = { ok: true, required: true, missing: ["terms", "privacy"] };
    expect(await startCheckout(owner, "starter", "monthly")).toEqual({ ok: false, code: "legal_required" });
    expect(sent).toHaveLength(0);
    expect(isApiCode("legal_required")).toBe(true);
  });
  it("records the acceptance server-side when the box was ticked, then continues", async () => {
    legal = { ok: true, required: true, missing: ["terms"] };
    expect(await startCheckout(owner, "starter", "monthly", undefined, true)).toMatchObject({ ok: true });
    expect(recordAcceptance).toHaveBeenCalledWith("u1", "checkout");
  });
  it("refuses if the acceptance could not be recorded, and if the record cannot be read at all", async () => {
    legal = { ok: true, required: true, missing: ["terms"] };
    recordAcceptance.mockResolvedValue(false);
    expect(await startCheckout(owner, "starter", "monthly", undefined, true)).toEqual({ ok: false, code: "legal_required" });
    legal = { ok: false, required: false, missing: [] };
    expect(await startCheckout(owner, "starter", "monthly", undefined, true)).toEqual({ ok: false, code: "server_error" });
    expect(sent).toHaveLength(0);
  });
  it("an already-accepted customer is not asked again", async () => {
    legal = { ok: true, required: true, missing: [] };
    expect(await startCheckout(owner, "starter", "monthly")).toMatchObject({ ok: true });
    expect(recordAcceptance).not.toHaveBeenCalled();
  });
});
