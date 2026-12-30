import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/env", () => ({ serverEnv: () => ({ STRIPE_SECRET_KEY: "sk_test_mock" }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
const update = vi.fn();
vi.mock("@/lib/billing/stripe", async (orig) => ({ ...(await orig<typeof import("@/lib/billing/stripe")>()), updateSubscriptionQuantity: (...a: unknown[]) => update(...a) }));
import { syncFacilityQuantity } from "@/lib/billing/facility-quantity";

const ORG = "11111111-2222-4333-8444-555555555555";
beforeEach(() => {
  rpc.mockReset(); update.mockReset();
  rpc.mockImplementation(async (fn: string) => fn === "billing_lock_acquire" ? { data: "tok", error: null }
    : fn === "billing_quantity_target" ? { data: { subscription: "sub_123456", quantity: 2 }, error: null } : { data: null, error: null });
});

describe("syncFacilityQuantity", () => {
  it("sets the subscription to the number of facilities, under the billing lock", async () => {
    update.mockResolvedValue({ from: 1, to: 2, changed: true });
    expect(await syncFacilityQuantity(ORG)).toBe("updated");
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ subscriptionId: "sub_123456", orgId: ORG, quantity: 2 }));
    expect(rpc).toHaveBeenCalledWith("billing_lock_release", expect.anything());
  });
  it("does nothing for an organisation that is not paying through Stripe", async () => {
    rpc.mockImplementation(async (fn: string) => fn === "billing_lock_acquire" ? { data: "tok", error: null } : { data: null, error: null });
    expect(await syncFacilityQuantity(ORG)).toBe("not_billed");
    expect(update).not.toHaveBeenCalled();
  });
  it("never throws: a Stripe failure is reported for the daily job to retry", async () => {
    update.mockRejectedValue(new Error("stripe down"));
    expect(await syncFacilityQuantity(ORG)).toBe("failed");
  });
  it("stays out of the way of a plan change already holding the lock", async () => {
    rpc.mockImplementation(async (fn: string) => fn === "billing_lock_acquire" ? { data: null, error: null } : { data: null, error: null });
    expect(await syncFacilityQuantity(ORG)).toBe("busy");
    expect(update).not.toHaveBeenCalled();
  });
});
