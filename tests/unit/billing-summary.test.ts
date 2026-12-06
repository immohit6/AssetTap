import { describe, expect, it } from "vitest";
import { STATUS_WORDS, usagePercent } from "@/lib/billing/summary";

describe("usagePercent", () => {
  it("is null for unlimited, rounds, and never passes 100", () => {
    expect(usagePercent(5, null)).toBeNull();
    expect(usagePercent(1, 3)).toBe(33);
    expect(usagePercent(0, 10)).toBe(0);
    expect(usagePercent(12, 10)).toBe(100);
  });
});

describe("status wording", () => {
  it("covers every state and always reassures that collecting and returning continue where growth is paused", () => {
    for (const k of ["none", "trialing", "active", "past_due", "cancelled", "suspended"] as const) expect(STATUS_WORDS[k].label.length).toBeGreaterThan(0);
    for (const k of ["past_due", "cancelled", "suspended"] as const) expect(STATUS_WORDS[k].help).toMatch(/collecting and returning/i);
  });
});
