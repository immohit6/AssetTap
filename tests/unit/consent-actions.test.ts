import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/env", () => ({ serverEnv: () => ({ APP_URL: "https://app.test" }) }));
vi.mock("@/lib/throttle", () => ({ requestIp: async () => "1.2.3.4", withinLimits: async () => true }));

let agreement: "not_needed" | "agreed" | "missing" | "changed" | "unreadable" = "agreed";
const marketing = vi.fn(async () => undefined);
vi.mock("@/lib/consent", () => ({ checkLegalAgreement: async () => agreement, applyMarketingChoice: (...a: unknown[]) => (marketing as unknown as (...x: unknown[]) => Promise<void>)(...a), loadConsentOptions: async () => ({}) }));
const recorded: string[] = [];
vi.mock("@/lib/legal", () => ({ recordLegalAcceptance: async (u: string, s: string) => { recorded.push(`${u}:${s}`); return true; }, legalStatus: async () => ({ ok: true, required: false, missing: [] }), legalCurrent: async () => ({}) }));

const auth = { signUp: vi.fn(), resend: vi.fn() };
const rpc = vi.fn(async () => ({ data: null, error: null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth, rpc }) }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: async () => ({ data: "none", error: null }) }) }));

const startCheckout = vi.fn(async (...args: unknown[]) => ({ ok: true as const, url: "https://checkout.test/pay", args }));
vi.mock("@/lib/billing/checkout", () => ({
  isPlan: (v: unknown) => v === "starter" || v === "professional" || v === "business",
  isInterval: (v: unknown) => v === "monthly" || v === "annual",
  loadOwner: async () => ({ ok: true, owner: { orgId: "o1", userId: "u1", status: { state: "payment_required", plan_key: "starter", interval: "monthly" }, supabase: {} } }),
  startCheckout: (...a: unknown[]) => startCheckout(...a), startPortal: vi.fn(),
}));
vi.mock("@/lib/billing/plan-change", () => ({ changePlan: vi.fn() }));
vi.mock("@/lib/billing/catalogue", () => ({ planOnSale: async () => true, loadCatalogue: async () => null }));

import { signUpAction } from "@/app/auth-actions";
import { checkoutAction } from "@/app/manage/billing/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const redirected = async (fn: () => Promise<unknown>) => { try { await fn(); return "no redirect"; } catch (e) { return (e as Error).message.replace("REDIRECT:", ""); } };
const signUpForm = () => form({ email: "new@example.com", password: "a-long-safe-password-1", confirmPassword: "a-long-safe-password-1", fullName: "Pat Example", phone: "0400000000" });
const pay = { plan: "starter", interval: "monthly" };

beforeEach(() => { vi.clearAllMocks(); agreement = "agreed"; recorded.length = 0; auth.signUp.mockResolvedValue({ data: { user: { id: "new-user" }, session: null }, error: null }); });

describe("paying: the agreement box", () => {
  it("agreed: continues to Stripe, records the acceptance, and applies the separate promotional choice", async () => {
    expect(await redirected(() => checkoutAction(form({ ...pay, legal_agreement: "1", marketing_opt_in: "1" })))).toBe("https://checkout.test/pay");
    expect(startCheckout).toHaveBeenCalledTimes(1);
    expect(startCheckout.mock.calls[0]![4]).toBe(true);        // acceptLegal
    expect(marketing).toHaveBeenCalledTimes(1);
  });
  it("not ticked: back to the payment page with a plain message, and Stripe is never opened", async () => {
    agreement = "missing";
    expect(await redirected(() => checkoutAction(form(pay)))).toBe("/account/payment?problem=legal_required");
    expect(startCheckout).not.toHaveBeenCalled();
    expect(marketing).not.toHaveBeenCalled();
  });
  it("the text changed while the page was open: asks again", async () => {
    agreement = "changed";
    expect(await redirected(() => checkoutAction(form({ ...pay, legal_agreement: "1" })))).toBe("/account/payment?problem=legal_required");
    expect(startCheckout).not.toHaveBeenCalled();
  });
  it("versions cannot be read: nothing is charged and the customer is told to try again", async () => {
    agreement = "unreadable";
    expect(await redirected(() => checkoutAction(form({ ...pay, legal_agreement: "1" })))).toBe("/account/payment?problem=checkout_unavailable");
    expect(startCheckout).not.toHaveBeenCalled();
  });
  it("nothing to accept yet: payment is not blocked, and nothing is recorded as accepted", async () => {
    agreement = "not_needed";
    expect(await redirected(() => checkoutAction(form(pay)))).toBe("https://checkout.test/pay");
    expect(startCheckout.mock.calls[0]![4]).toBe(false);
  });
});

describe("signing up: the agreement box", () => {
  it("not ticked: no account is created", async () => {
    agreement = "missing";
    const r = await signUpAction({}, signUpForm());
    expect(r.error).toMatch(/tick the box/i);
    expect(auth.signUp).not.toHaveBeenCalled();
  });
  it("older text ticked: no account is created, and the message says the Terms were updated", async () => {
    agreement = "changed";
    expect((await signUpAction({}, signUpForm())).error).toMatch(/updated/i);
    expect(auth.signUp).not.toHaveBeenCalled();
  });
  it("versions cannot be read: no account is created (never silently skipped)", async () => {
    agreement = "unreadable";
    expect((await signUpAction({}, signUpForm())).error).toMatch(/couldn't check/i);
    expect(auth.signUp).not.toHaveBeenCalled();
  });
  it("agreed: the account is created and the acceptance is recorded against it", async () => {
    await signUpAction({}, signUpForm());
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    expect(recorded).toEqual(["new-user:signup"]);
  });
  it("nothing to accept yet: the account is created and no acceptance is recorded", async () => {
    agreement = "not_needed";
    await signUpAction({}, signUpForm());
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    expect(recorded).toEqual([]);
  });
});
