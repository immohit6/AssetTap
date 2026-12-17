import { describe, expect, it } from "vitest";
import { capacityLabel, parsePublicCatalogue, smallestPlanFor, type PublicPlan } from "@/lib/billing/public-catalogue";

const plan = (key: string, order: number, over: Record<string, unknown> = {}) => ({
  key, name: key[0]!.toUpperCase() + key.slice(1), version: 1, status: "published", display_order: order, effective_from: "2026-12-01T00:00:00Z",
  monthly_cents: 1000 * order, annual_cents: 10000 * order, setup_fee_cents: 0, tax_treatment: "exclusive",
  active_assets_per_facility: 10 * order, assets_unlimited: false, staff: "unlimited", features: [], ...over,
});
const api = (plans: unknown[], over: Record<string, unknown> = {}) => ({ ok: true, currency: "AUD", tax: "exclusive", mode: "test", catalogue_version: 1, trial_days: 0, grace_days: 7, trial_requires_card: false, plans, ...over });
const three = () => [plan("starter", 1), plan("professional", 2), plan("business", 3)];

describe("public catalogue contract", () => {
  it("accepts the normal three plans and keeps the order the API gave (never re-sorts by name)", () => {
    const c = parsePublicCatalogue(api([plan("business", 1), plan("starter", 2), plan("professional", 3)]));
    expect(c!.plans.map((p) => p.key)).toEqual(["business", "starter", "professional"]);
  });
  it("accepts one or two plans (a plan that is not ready is absent, the page still works) but not none and not four", () => {
    expect(parsePublicCatalogue(api([plan("starter", 1)]))).not.toBeNull();
    expect(parsePublicCatalogue(api([plan("starter", 1), plan("business", 2)]))).not.toBeNull();
    expect(parsePublicCatalogue(api([]))).toBeNull();
    expect(parsePublicCatalogue(api([...three(), plan("starter", 4)]))).toBeNull();
  });
  it("rejects private plan keys, duplicates, drafts and mixed tax treatment", () => {
    expect(parsePublicCatalogue(api([plan("pilot", 1)]))).toBeNull();
    expect(parsePublicCatalogue(api([plan("starter", 1), plan("starter", 2)]))).toBeNull();
    expect(parsePublicCatalogue(api([plan("starter", 1, { status: "draft" })]))).toBeNull();
    expect(parsePublicCatalogue(api([plan("starter", 1, { tax_treatment: "inclusive" })]))).toBeNull();
  });
  it("handles unlimited: null limit with the flag set, and refuses the two disagreeing", () => {
    const ok = parsePublicCatalogue(api([plan("business", 1, { active_assets_per_facility: null, assets_unlimited: true })]));
    expect(ok).not.toBeNull();
    expect(capacityLabel(ok!.plans[0]!)).toBe("Unlimited active items per facility");
    expect(parsePublicCatalogue(api([plan("business", 1, { active_assets_per_facility: null, assets_unlimited: false })]))).toBeNull();
    expect(parsePublicCatalogue(api([plan("business", 1, { active_assets_per_facility: 5, assets_unlimited: true })]))).toBeNull();
  });
  it("carries the setup fee through (it was previously dropped) and refuses a negative one", () => {
    const c = parsePublicCatalogue(api([plan("starter", 1, { setup_fee_cents: 9900 })]));
    expect(c!.plans[0]!.setup_fee_cents).toBe(9900);
    expect(parsePublicCatalogue(api([plan("starter", 1, { setup_fee_cents: -1 })]))).toBeNull();
  });
  it("refuses a broken price, a trial that needs a card, a wrong currency and non-objects", () => {
    expect(parsePublicCatalogue(api([plan("starter", 1, { monthly_cents: 0 })]))).toBeNull();
    expect(parsePublicCatalogue(api([plan("starter", 1, { monthly_cents: 9.5 })]))).toBeNull();
    expect(parsePublicCatalogue(api(three(), { trial_requires_card: true }))).toBeNull();
    expect(parsePublicCatalogue(api(three(), { currency: "USD" }))).toBeNull();
    expect(parsePublicCatalogue(null)).toBeNull();
    expect(parsePublicCatalogue("plans")).toBeNull();
  });
  it("picks the smallest plan that fits, counting unlimited as the largest", () => {
    const plans = parsePublicCatalogue(api([plan("starter", 1), plan("professional", 2), plan("business", 3, { active_assets_per_facility: null, assets_unlimited: true })]))!.plans as PublicPlan[];
    expect(smallestPlanFor(plans, 5)!.key).toBe("starter");
    expect(smallestPlanFor(plans, 20)!.key).toBe("professional");
    expect(smallestPlanFor(plans, 500)!.key).toBe("business");
    expect(smallestPlanFor(plans.slice(0, 2), 500)).toBeNull();
  });
});
