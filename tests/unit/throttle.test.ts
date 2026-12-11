import { describe, it, expect, vi, beforeEach } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));
import { withinLimits } from "@/lib/throttle";

// Audit finding 17: when the counter is down the throttle used to allow everything, including the operator console sign-in.
const rule = [{ kind: "k", value: "v", windowSeconds: 60, max: 3 }];
describe("rate limiting when the counter is unavailable", () => {
  beforeEach(() => rpc.mockReset());
  it("counts normally", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    expect(await withinLimits(rule)).toBe(true);
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await withinLimits(rule)).toBe(false);
  });
  it("allows ordinary sign-in when the counter throws or errors (documented: Supabase Auth has its own limits)", async () => {
    rpc.mockRejectedValue(new Error("down"));
    expect(await withinLimits(rule)).toBe(true);
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await withinLimits(rule)).toBe(true);
  });
  it("refuses the operator console sign-in when the counter is unavailable", async () => {
    rpc.mockRejectedValue(new Error("down"));
    expect(await withinLimits(rule, { failClosed: true })).toBe(false);
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await withinLimits(rule, { failClosed: true })).toBe(false);
  });
});
