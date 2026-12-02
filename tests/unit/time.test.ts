import { describe, expect, it } from "vitest";
import { formatDuration, formatInTimeZone, isOverdue, zonedDayEndUtc, zonedDayStartUtc } from "@/lib/time";

describe("time helpers", () => {
  it("formats UTC instants in the facility zone (AEDT vs AEST)", () => {
    expect(formatInTimeZone("2026-12-01T13:30:00Z", "Australia/Melbourne")).toBe("02 Dec 2026, 00:30");
    expect(formatInTimeZone("2026-06-01T13:30:00Z", "Australia/Melbourne")).toBe("01 Jun 2026, 23:30");
    expect(formatInTimeZone("2026-06-01T13:30:00Z", "Australia/Perth")).toBe("01 Jun 2026, 21:30");
  });
  it("local day boundaries are DST-aware", () => {
    expect(zonedDayStartUtc("2026-12-01", "Australia/Melbourne").toISOString()).toBe("2026-11-30T13:00:00.000Z");
    expect(zonedDayStartUtc("2026-06-01", "Australia/Melbourne").toISOString()).toBe("2026-05-31T14:00:00.000Z");
    expect(zonedDayEndUtc("2026-12-01", "Australia/Melbourne").toISOString()).toBe("2026-12-01T13:00:00.000Z");
    // DST starts Sun 4 Oct 2026 in Melbourne: that local day is only 23 hours long
    const len = zonedDayEndUtc("2026-10-04", "Australia/Melbourne").getTime() - zonedDayStartUtc("2026-10-04", "Australia/Melbourne").getTime();
    expect(len).toBe(23 * 3_600_000);
    expect(zonedDayStartUtc("2026-12-01", "UTC").toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(() => zonedDayStartUtc("1 Dec 2026", "UTC")).toThrow();
  });
  it("overdue is strictly longer than the threshold", () => {
    const out = "2026-12-01T00:00:00Z";
    expect(isOverdue(out, 12, new Date("2026-12-01T11:59:59Z"))).toBe(false);
    expect(isOverdue(out, 12, new Date("2026-12-01T12:00:00Z"))).toBe(false);
    expect(isOverdue(out, 12, new Date("2026-12-01T12:00:01Z"))).toBe(true);
    expect(isOverdue(out, 4, new Date("2026-12-01T05:00:00Z"))).toBe(true);
  });
  it("durations read plainly", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    expect(formatDuration("2026-12-01T11:30:00Z", now)).toBe("30 min");
    expect(formatDuration("2026-12-01T09:15:00Z", now)).toBe("2 h 45 min");
    expect(formatDuration("2026-11-27T12:00:00Z", now)).toBe("4 days");
  });
});
