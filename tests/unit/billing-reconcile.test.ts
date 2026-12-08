import { describe, expect, it } from "vitest";
import { reconcile, type LocalBilling, type RemoteSubscription } from "@/lib/billing/reconcile";

const L = (o: Partial<LocalBilling> = {}): LocalBilling => ({ org_id: "o1", name: "Acme Care", plan_key: "professional", status: "active", interval: "monthly", stripe_subscription_id: "sub_1", current_period_end: "2027-01-10T00:00:00Z", suspended: false, ...o });
const R = (o: Partial<RemoteSubscription> = {}): RemoteSubscription => ({ id: "sub_1", status: "active", current_period_end: Date.parse("2027-01-10T00:00:00Z") / 1000, org_id: "o1", interval: "monthly", plan_key: "professional", ...o });

describe("reconcile", () => {
  it("finds nothing when both sides agree, ignoring organisations with no subscription", () => {
    expect(reconcile([L(), L({ org_id: "o2", stripe_subscription_id: null, status: "none" })], [R()])).toEqual([]);
  });
  it("reports a status, plan, interval and period difference", () => {
    const f = reconcile([L()], [R({ status: "past_due", plan_key: "business", interval: "annual", current_period_end: Date.parse("2027-02-10T00:00:00Z") / 1000 })]);
    expect(f.map((x) => x.kind).sort()).toEqual(["interval_differs", "period_differs", "plan_differs", "status_differs"]);
  });
  it("treats period ends within a day as equal", () => {
    expect(reconcile([L()], [R({ current_period_end: Date.parse("2027-01-10T20:00:00Z") / 1000 })])).toEqual([]);
  });
  it("maps Stripe's words to ours (unpaid is past due, canceled is cancelled)", () => {
    expect(reconcile([L({ status: "past_due" })], [R({ status: "unpaid" })])).toEqual([]);
    expect(reconcile([L({ status: "cancelled" })], [R({ status: "canceled" })])).toEqual([]);
  });
  it("does not flag a suspended organisation for the status difference", () => {
    expect(reconcile([L({ status: "suspended", suspended: true })], [R()])).toEqual([]);
  });
  it("reports a subscription missing at Stripe and an active one AssetTap does not know", () => {
    const f = reconcile([L()], [R({ id: "sub_other", org_id: "o9" })]);
    expect(f.map((x) => x.kind).sort()).toEqual(["missing_at_stripe", "unknown_at_assettap"]);
  });
  it("ignores cancelled subscriptions Stripe still lists", () => {
    expect(reconcile([L({ stripe_subscription_id: null, status: "none" })], [R({ id: "sub_old", status: "canceled" })])).toEqual([]);
  });
  it("reports two live subscriptions for one organisation (a double charge risk)", () => {
    const f = reconcile([L()], [R(), R({ id: "sub_2" })]);
    expect(f).toContainEqual({ kind: "duplicate_subscriptions", org_id: "o1", subscriptions: ["sub_1", "sub_2"] });
  });
  it("does not change its inputs", () => {
    const l = [L()]; const r = [R({ status: "past_due" })]; const before = JSON.stringify([l, r]);
    reconcile(l, r); expect(JSON.stringify([l, r])).toBe(before);
  });
});
