import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ serverEnv: () => ({}) }));
vi.mock("server-only", () => ({}));
import { PRICE_ENV, PRICE_ENV_LEGACY } from "@/lib/billing/plans";
import { billingMode, planForPrice, priceIdFor } from "@/lib/billing/readiness";

const KEY = { STRIPE_SECRET_KEY: "sk_test_" + "x".repeat(20), STRIPE_WEBHOOK_SECRET: "whsec_" + "x".repeat(20) };

describe("Stripe price settings use the plan names customers see", () => {
  it("names Essential, Standard and Plus", () => {
    expect(PRICE_ENV.starter).toEqual({ monthly: "STRIPE_PRICE_ESSENTIAL_MONTHLY", annual: "STRIPE_PRICE_ESSENTIAL_ANNUAL" });
    expect(PRICE_ENV.professional.monthly).toBe("STRIPE_PRICE_STANDARD_MONTHLY");
    expect(PRICE_ENV.business.annual).toBe("STRIPE_PRICE_PLUS_ANNUAL");
  });
  it("reads the new name", () => {
    expect(priceIdFor("starter", "monthly", { STRIPE_PRICE_ESSENTIAL_MONTHLY: "price_new" })).toBe("price_new");
  });
  it("still reads the earlier name, so an existing site keeps working", () => {
    expect(priceIdFor("professional", "annual", { STRIPE_PRICE_PROFESSIONAL_ANNUAL: "price_old" })).toBe("price_old");
  });
  it("prefers the new name when both are set", () => {
    expect(priceIdFor("business", "monthly", { STRIPE_PRICE_PLUS_MONTHLY: "price_new", STRIPE_PRICE_BUSINESS_MONTHLY: "price_old" })).toBe("price_new");
  });
  it("ignores empty values and falls back", () => {
    expect(priceIdFor("starter", "annual", { STRIPE_PRICE_ESSENTIAL_ANNUAL: "", STRIPE_PRICE_STARTER_ANNUAL: "price_old" })).toBe("price_old");
    expect(priceIdFor("starter", "annual", { STRIPE_PRICE_ESSENTIAL_ANNUAL: "" })).toBeNull();
  });
  it("matches a Stripe price back to its plan from either name", () => {
    expect(planForPrice("price_n", { STRIPE_PRICE_STANDARD_MONTHLY: "price_n" })).toBe("professional");
    expect(planForPrice("price_o", { STRIPE_PRICE_BUSINESS_ANNUAL: "price_o" })).toBe("business");
  });
  it("turns checkout on with every price set under the new names, and with a mix of old and new", () => {
    const all = Object.fromEntries(Object.values(PRICE_ENV).flatMap((p) => Object.values(p)).map((n) => [n, "price_" + n]));
    expect(billingMode({ ...KEY, ...all })).toBe("test");
    const mixed = { ...all, STRIPE_PRICE_PLUS_ANNUAL: undefined, [PRICE_ENV_LEGACY.business.annual]: "price_legacy" };
    expect(billingMode({ ...KEY, ...mixed })).toBe("test");
  });
  it("stays off when one price is missing under both names", () => {
    const all = Object.fromEntries(Object.values(PRICE_ENV).flatMap((p) => Object.values(p)).map((n) => [n, "price_" + n]));
    expect(billingMode({ ...KEY, ...all, STRIPE_PRICE_PLUS_ANNUAL: undefined })).toBe("enquiry");
  });
});
