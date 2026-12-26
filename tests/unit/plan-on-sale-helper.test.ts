import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
let reply: { data: unknown; error: unknown } | "throw" = { data: null, error: null };
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: async () => { if (reply === "throw") throw new Error("network"); return reply; } }) }));

import { planOnSale } from "@/lib/billing/catalogue";

const listed = (...keys: string[]) => ({ data: { trial_days: 0, plans: keys.map((key) => ({ key, name: key, monthly_cents: 1, annual_cents: 1, active_assets_per_facility: 1 })) }, error: null });
beforeEach(() => { reply = { data: null, error: null }; });

describe("planOnSale", () => {
  it("is true for a plan in the public list and false for one that is not (switched off, unpublished, or unknown)", async () => {
    reply = listed("starter", "business");
    expect(await planOnSale("starter")).toBe(true);
    expect(await planOnSale("business")).toBe(true);
    expect(await planOnSale("professional")).toBe(false);
    expect(await planOnSale("pilot")).toBe(false);
    expect(await planOnSale("")).toBe(false);
  });
  it("is null, never true, when the list cannot be read (a database error, no data, or a network failure)", async () => {
    reply = { data: null, error: { message: "down" } }; expect(await planOnSale("starter")).toBeNull();
    reply = { data: null, error: null }; expect(await planOnSale("starter")).toBeNull();
    reply = "throw"; expect(await planOnSale("starter")).toBeNull();
  });
});
