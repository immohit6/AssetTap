import { describe, expect, it } from "vitest";
import { signStripePayload, verifyStripeSignature } from "@/lib/billing/webhook";
import { mapStatus, parseEnvelope, toBillingUpdate } from "@/lib/billing/events";

const SECRET = "whsec_test_0123456789abcdef";
const NOW = 1_800_000_000;
const body = '{"id":"evt_1"}';

describe("verifyStripeSignature", () => {
  it("accepts a correctly signed, fresh payload", () => {
    expect(verifyStripeSignature(body, signStripePayload(body, SECRET, NOW), SECRET, NOW)).toEqual({ ok: true });
  });
  it("rejects a changed body, a wrong secret, or a missing/garbled header", () => {
    const h = signStripePayload(body, SECRET, NOW);
    expect(verifyStripeSignature(body + " ", h, SECRET, NOW)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyStripeSignature(body, h, "whsec_other_0123456789abcdef", NOW)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyStripeSignature(body, null, SECRET, NOW)).toEqual({ ok: false, reason: "missing" });
    expect(verifyStripeSignature(body, "garbage", SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyStripeSignature(body, `t=${NOW},v1=abcd`, SECRET, NOW)).toEqual({ ok: false, reason: "malformed" });
  });
  it("rejects a replay outside the five-minute window, in either direction", () => {
    const h = signStripePayload(body, SECRET, NOW);
    expect(verifyStripeSignature(body, h, SECRET, NOW + 301)).toEqual({ ok: false, reason: "too_old" });
    expect(verifyStripeSignature(body, h, SECRET, NOW - 301)).toEqual({ ok: false, reason: "too_old" });
    expect(verifyStripeSignature(body, h, SECRET, NOW + 299).ok).toBe(true);
  });
  it("accepts any one matching signature (secret rotation sends two)", () => {
    const good = signStripePayload(body, SECRET, NOW).split("v1=")[1]!;
    const header = `t=${NOW},v1=${"0".repeat(64)},v1=${good}`;
    expect(verifyStripeSignature(body, header, SECRET, NOW).ok).toBe(true);
  });
  it("cannot be satisfied by swapping the timestamp", () => {
    const good = signStripePayload(body, SECRET, NOW).split("v1=")[1]!;
    expect(verifyStripeSignature(body, `t=${NOW + 10},v1=${good}`, SECRET, NOW + 10)).toEqual({ ok: false, reason: "mismatch" });
  });
});

const ORG = "11111111-2222-4333-8444-555555555555";
const ev = (type: string, obj: Record<string, unknown>, id = "evt_x") =>
  parseEnvelope({ id, type, created: NOW, livemode: false, data: { object: obj } });
const sub = (over: Record<string, unknown> = {}) => ({
  id: "sub_1", customer: "cus_1", status: "active", current_period_end: NOW + 86400,
  metadata: { org_id: ORG, plan_key: "starter" }, items: { data: [{ plan: { interval: "month" } }] }, ...over,
});

describe("toBillingUpdate", () => {
  it("maps an active subscription using our own metadata", () => {
    const e = ev("customer.subscription.updated", sub());
    expect(e.success).toBe(true);
    if (!e.success) return;
    const u = toBillingUpdate(e.data)!;
    expect(u).toMatchObject({ orgId: ORG, planKey: "starter", status: "active", interval: "monthly", customer: "cus_1", subscription: "sub_1" });
    expect(u.periodEnd?.toISOString()).toBe(new Date((NOW + 86400) * 1000).toISOString());
  });
  it("reads the paid-until date from the first item on current Stripe API versions (the subscription no longer carries it)", () => {
    const e = ev("customer.subscription.updated", sub({ current_period_end: undefined, items: { data: [{ plan: { interval: "year" }, current_period_end: NOW + 365 * 86400 }] } }));
    expect(e.success).toBe(true);
    if (!e.success) return;
    const u = toBillingUpdate(e.data)!;
    expect(u.interval).toBe("annual");
    expect(u.periodEnd?.toISOString()).toBe(new Date((NOW + 365 * 86400) * 1000).toISOString());
  });
  it("reads a cancellation scheduled in the portal (at period end, or at a set time), and none once the subscription has ended", () => {
    const atEnd = ev("customer.subscription.updated", sub({ cancel_at_period_end: true }));
    if (!atEnd.success) throw new Error("bad envelope");
    expect(toBillingUpdate(atEnd.data)!.cancelAt?.toISOString()).toBe(new Date((NOW + 86400) * 1000).toISOString());
    const setTime = ev("customer.subscription.updated", sub({ cancel_at: NOW + 7200 }));
    if (!setTime.success) throw new Error("bad envelope");
    expect(toBillingUpdate(setTime.data)!.cancelAt?.toISOString()).toBe(new Date((NOW + 7200) * 1000).toISOString());
    const none = ev("customer.subscription.updated", sub());
    if (!none.success) throw new Error("bad envelope");
    expect(toBillingUpdate(none.data)!.cancelAt).toBeNull();
    const ended = ev("customer.subscription.deleted", sub({ cancel_at_period_end: true, status: "canceled" }));
    if (!ended.success) throw new Error("bad envelope");
    expect(toBillingUpdate(ended.data)!.cancelAt).toBeNull();
  });
  it("has no paid-until date when neither the subscription nor its item has one", () => {
    const e = ev("customer.subscription.updated", sub({ current_period_end: null }));
    if (!e.success) throw new Error("bad envelope");
    expect(toBillingUpdate(e.data)!.periodEnd).toBeNull();
  });
  it("maps statuses: failed payment is past_due, incomplete waits for payment (never paid access)", () => {
    expect(mapStatus("trialing")).toBe("trialing");
    expect(mapStatus("past_due")).toBe("past_due");
    expect(mapStatus("unpaid")).toBe("past_due");
    expect(mapStatus("canceled")).toBe("cancelled");
    expect(mapStatus("incomplete")).toBe("incomplete");
    expect(mapStatus("incomplete_expired")).toBe("incomplete");
    expect(mapStatus("something_new")).toBeNull();
  });
  it("treats a deleted subscription as cancelled and reads the yearly interval", () => {
    const e = ev("customer.subscription.deleted", sub({ status: "active", items: { data: [{ plan: { interval: "year" } }] } }));
    if (!e.success) throw new Error("bad");
    const u = toBillingUpdate(e.data)!;
    expect(u.status).toBe("cancelled"); expect(u.interval).toBe("annual");
  });
  it("ignores other event types, and subscriptions without our metadata or with a bad id", () => {
    for (const [type, obj] of [
      ["invoice.paid", sub()],
      ["customer.subscription.updated", sub({ metadata: {} })],
      ["customer.subscription.updated", sub({ metadata: { org_id: "not-a-uuid", plan_key: "starter" } })],
      ["customer.subscription.updated", sub({ metadata: { org_id: ORG, plan_key: "Bad Plan!" } })],
      ["customer.subscription.updated", sub({ status: "something_new" })],
    ] as const) {
      const e = ev(type, obj as Record<string, unknown>);
      if (!e.success) throw new Error("bad");
      expect(toBillingUpdate(e.data)).toBeNull();
    }
  });
  it("rejects a malformed envelope", () => {
    expect(ev("x", {}, "").success).toBe(false);
    expect(parseEnvelope({ id: "e", type: "t" }).success).toBe(false);
  });
});

describe("plan changed in the payment provider's portal (regression)", () => {
  // The portal changes the subscription's price, not the metadata we set at checkout, so the price decides the plan.
  const byPrice = (id: string) => ({ price_plus_m: "business", price_ess_m: "starter" } as Record<string, string>)[id] ?? null;
  it("uses our configured price to find the plan, over the (stale) checkout metadata", () => {
    const e = ev("customer.subscription.updated", sub({ items: { data: [{ price: { id: "price_plus_m" }, plan: { interval: "month" } }] } }));
    if (!e.success) throw new Error("bad");
    expect(toBillingUpdate(e.data, byPrice)!.planKey).toBe("business");
  });
  it("falls back to the metadata when the price is not one of ours", () => {
    const e = ev("customer.subscription.updated", sub({ items: { data: [{ price: { id: "price_unknown" }, plan: { interval: "month" } }] } }));
    if (!e.success) throw new Error("bad");
    expect(toBillingUpdate(e.data, byPrice)!.planKey).toBe("starter");
  });
});
