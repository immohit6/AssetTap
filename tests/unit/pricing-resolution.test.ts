/**
 * Audit findings 3 and 4: the price charged must be the price published, never a legacy or stale one.
 *  - A published zero setup fee must not be replaced by the old shared setup-fee setting.
 *  - A failed catalogue lookup must not fall back to old prices (checkout stays off instead).
 *  - A later published version with no Stripe price must not fall back to the original version's price.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const env: Record<string, unknown> = {};
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

import { resolvePriceId, resolveSetupPriceId } from "@/lib/billing/pricing";

const published = (over: Record<string, unknown>) => ({ data: { version: 1, setup_fee_cents: 0, monthly: null, annual: null, setup: null, ...over }, error: null });

beforeEach(() => {
  rpc.mockReset();
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, { STRIPE_SECRET_KEY: "sk_test_" + "x".repeat(20), STRIPE_WEBHOOK_SECRET: "whsec_x", STRIPE_PRICE_SETUP_FEE: "price_legacy_setup",
    STRIPE_PRICE_ESSENTIAL_MONTHLY: "price_legacy_month", STRIPE_PRICE_ESSENTIAL_ANNUAL: "price_legacy_year" });
});

describe("setup fee", () => {
  it("a published zero setup fee charges nothing, even when the old shared setup-fee setting exists", async () => {
    rpc.mockResolvedValue(published({ version: 2, setup_fee_cents: 0 }));
    expect(await resolveSetupPriceId("starter")).toBeNull();
  });
  it("the original version, published with a zero fee, also charges nothing (what the catalogue shows is what is charged)", async () => {
    rpc.mockResolvedValue(published({ version: 1, setup_fee_cents: 0 }));
    expect(await resolveSetupPriceId("starter")).toBeNull();
  });
  it("a published fee uses its own Stripe price", async () => {
    rpc.mockResolvedValue(published({ version: 2, setup_fee_cents: 9900, setup: "price_new_setup" }));
    expect(await resolveSetupPriceId("starter")).toBe("price_new_setup");
  });
  it("a published fee with no Stripe price is reported as missing (checkout must refuse), not dropped or replaced", async () => {
    rpc.mockResolvedValue(published({ version: 2, setup_fee_cents: 9900, setup: null }));
    await expect(resolveSetupPriceId("starter")).rejects.toThrow(/setup fee/i);
  });
  it("a failed lookup never falls back to the old setting", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(resolveSetupPriceId("starter")).rejects.toThrow();
  });
  it("only when the database has no published version at all does the original setting apply", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await resolveSetupPriceId("starter")).toBe("price_legacy_setup");
  });
});

describe("recurring price", () => {
  it("uses the published version's Stripe price", async () => {
    rpc.mockResolvedValue(published({ version: 2, monthly: "price_v2_month", annual: "price_v2_year" }));
    expect(await resolvePriceId("starter", "monthly")).toBe("price_v2_month");
    expect(await resolvePriceId("starter", "annual")).toBe("price_v2_year");
  });
  it("a failed lookup (error or thrown) means no price, never the old setting", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    expect(await resolvePriceId("starter", "monthly")).toBeNull();
    rpc.mockRejectedValueOnce(new Error("network"));
    expect(await resolvePriceId("starter", "monthly")).toBeNull();
  });
  it("a later published version without a Stripe price never falls back to the original version's price", async () => {
    rpc.mockResolvedValue(published({ version: 2, monthly: null, annual: null }));
    expect(await resolvePriceId("starter", "monthly")).toBeNull();
  });
  it("the original version (no Stripe prices in the database) still uses the original settings", async () => {
    rpc.mockResolvedValue(published({ version: 1 }));
    expect(await resolvePriceId("starter", "monthly")).toBe("price_legacy_month");
  });
  it("with no published version row, the original settings apply", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await resolvePriceId("starter", "annual")).toBe("price_legacy_year");
  });
});
