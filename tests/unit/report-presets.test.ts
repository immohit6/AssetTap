import { describe, expect, it } from "vitest";
import { localToday, reportPresets } from "@/lib/utilisation";

describe("report presets", () => {
  it("builds four ranges ending today", () => {
    const p = reportPresets("2026-12-08");
    expect(p.map((x) => x.label)).toEqual(["Last 7 days", "Last 30 days", "Last 90 days", "This month"]);
    expect(p[0]).toMatchObject({ from: "2026-12-02", to: "2026-12-08" });
    expect(p[1]!.from).toBe("2026-11-09");
    expect(p[3]!.from).toBe("2026-12-01");
    expect(p.every((x) => x.to === "2026-12-08")).toBe(true);
  });
  it("crosses a year boundary", () => {
    expect(reportPresets("2027-01-03")[0]!.from).toBe("2026-12-28");
  });
  it("uses the facility's own date, not UTC", () => {
    const now = new Date("2026-12-07T23:30:00Z"); // already 8 Dec in Sydney
    expect(localToday("Australia/Sydney", now)).toBe("2026-12-08");
    expect(localToday("UTC", now)).toBe("2026-12-07");
  });
});
