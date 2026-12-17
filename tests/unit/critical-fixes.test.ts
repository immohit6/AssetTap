import { beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_ROUTING } from "./_routing";

const rpc = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));

import { throttleKey, withinLimits } from "@/lib/throttle";
import { parseEnvelope, toBillingNotice } from "@/lib/billing/events";
import { renderAccountNotice, drainAccountNotices } from "@/lib/notifications/account-notices";

const ORG = "11111111-2222-4333-8444-555555555555";
beforeEach(() => rpc.mockReset());

describe("sign-in and sign-up throttling", () => {
  it("hashes what it counts: no e-mail address or IP reaches the database", () => {
    const k = throttleKey("signup-email", "boss@example.com");
    expect(k).toMatch(/^signup-email:[0-9a-f]{40}$/);
    expect(k).not.toContain("example");
    expect(throttleKey("signup-email", "boss@example.com")).toBe(k);
    expect(throttleKey("login-email", "boss@example.com")).not.toBe(k);
  });
  it("allows only while every rule is within its limit", async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: false, error: null });
    expect(await withinLimits([{ kind: "a", value: "1", windowSeconds: 60, max: 1 }, { kind: "b", value: "2", windowSeconds: 60, max: 1 }])).toBe(false);
    rpc.mockResolvedValue({ data: true, error: null });
    expect(await withinLimits([{ kind: "a", value: "1", windowSeconds: 60, max: 1 }])).toBe(true);
  });
  it("fails open (and logs) when the counter is unavailable, leaving Supabase Auth's own limits in place", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    expect(await withinLimits([{ kind: "a", value: "1", windowSeconds: 60, max: 1 }])).toBe(true);
  });
});

describe("payment notices from Stripe (recorded once, for the right organisation)", () => {
  const ev = (type: string, object: Record<string, unknown>) => {
    const e = parseEnvelope({ id: "evt_1", type, created: 1, livemode: false, data: { object } });
    if (!e.success) throw new Error("bad envelope");
    return e.data;
  };
  it("finds our organisation from metadata, the checkout reference or the invoice's subscription details", () => {
    expect(toBillingNotice(ev("checkout.session.completed", { client_reference_id: ORG }))).toEqual({ eventId: "evt_1", type: "checkout.session.completed", orgId: ORG });
    expect(toBillingNotice(ev("invoice.payment_failed", { subscription_details: { metadata: { org_id: ORG } } }))?.orgId).toBe(ORG);
    expect(toBillingNotice(ev("invoice.payment_failed", { parent: { subscription_details: { metadata: { org_id: ORG.toUpperCase() } } } }))?.orgId).toBe(ORG);
    expect(toBillingNotice(ev("charge.refunded", { metadata: { org_id: "not-a-uuid" } }))?.orgId).toBeNull();
  });
  it("ignores event types it does not record", () => {
    expect(toBillingNotice(ev("customer.created", { metadata: { org_id: ORG } }))).toBeNull();
  });
});

describe("MFA reset e-mail", () => {
  it("says what happened and what to do, and contains no codes or sign-in links", () => {
    const m = renderAccountNotice({ id: "n1", kind: "mfa_reset", email: "sarah@example.com" }, "https://app.example.test", "help@example.test");
    expect(m.to).toBe("sarah@example.com");
    expect(m.subject).toMatch(/two-step sign-in was reset/);
    expect(m.text).toContain("https://app.example.test/login");
    expect(m.text).toContain("help@example.test");
    expect(m.text).not.toMatch(/token|code=|otp/i);
  });
  it("marks each notice sent, or failed for a retry, without stopping the rest", async () => {
    rpc.mockImplementation(async (fn: string) => fn === "claim_account_notices"
      ? { data: [{ id: "a", kind: "mfa_reset", email: "a@x.test" }, { id: "b", kind: "mfa_reset", email: "b@x.test" }], error: null }
      : { data: null, error: null });
    const send = vi.fn().mockRejectedValueOnce(new Error("smtp down")).mockResolvedValueOnce(undefined);
    expect(await drainAccountNotices({ send }, "https://app.example.test", "help@example.test", TEST_ROUTING)).toEqual({ sent: 1, failed: 1 });
    expect(rpc).toHaveBeenCalledWith("finish_account_notice", { p_id: "a", p_sent: false, p_error: "Error: smtp down" });
    expect(rpc).toHaveBeenCalledWith("finish_account_notice", { p_id: "b", p_sent: true, p_error: null });
  });
});
