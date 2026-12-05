import { describe, expect, it } from "vitest";
import { byCategory, idleItems, parseReportRange } from "@/lib/utilisation";

const NOW = new Date("2026-06-15T05:00:00Z");   // 15:00 on 15 June in Melbourne

describe("report range", () => {
  it("defaults to the last 30 local days ending today", () => {
    expect(parseReportRange({}, "Australia/Melbourne", NOW)).toMatchObject({ from: "2026-05-17", to: "2026-06-15" });
  });
  it("uses the facility's local date, not UTC's", () => {
    const lateUtc = new Date("2026-06-14T20:00:00Z");   // already the 15th in Melbourne
    expect(parseReportRange({}, "Australia/Melbourne", lateUtc).to).toBe("2026-06-15");
    expect(parseReportRange({}, "UTC", lateUtc).to).toBe("2026-06-14");
  });
  it("turns local dates into real instants, daylight saving included", () => {
    const r = parseReportRange({ from: "2026-10-04", to: "2026-10-04" }, "Australia/Melbourne", NOW);
    expect(r.fromUtc.toISOString()).toBe("2026-10-03T14:00:00.000Z");
    expect(r.toUtc.toISOString()).toBe("2026-10-04T13:00:00.000Z");   // the 23-hour day when the clocks go forward
  });
  it("falls back for odd or reversed or over-long ranges", () => {
    expect(parseReportRange({ from: "nope", to: "2026-06-10" }, "UTC", NOW)).toMatchObject({ from: "2026-05-12", to: "2026-06-10" });
    expect(parseReportRange({ from: "2026-06-10", to: "2026-06-01" }, "UTC", NOW).from).toBe("2026-05-03");
    expect(parseReportRange({ from: "2020-01-01", to: "2026-06-01" }, "UTC", NOW).from).toBe("2026-05-03");
    expect(parseReportRange({ from: "2026-02-31", to: "2026-13-01" }, "UTC", NOW)).toMatchObject({ from: "2026-05-17", to: "2026-06-15" });
    expect(parseReportRange({ from: "2026-06-01", to: ["2026-06-05", "x"] }, "UTC", NOW)).toMatchObject({ from: "2026-06-01", to: "2026-06-05" });
  });
});

describe("report helpers", () => {
  const rows = [
    { asset_id: "1", name: "A", category: "Phone", status: "available", collections: 3, hours_out: 10.5, last_collected_at: null },
    { asset_id: "2", name: "B", category: "Phone", status: "available", collections: 0, hours_out: 0, last_collected_at: null },
    { asset_id: "3", name: "C", category: "", status: "available", collections: 1, hours_out: 20, last_collected_at: null },
    { asset_id: "4", name: "D", category: "Key", status: "missing", collections: 0, hours_out: 0, last_collected_at: null },
  ];
  it("totals by category, busiest first, with a name for uncategorised items", () => {
    expect(byCategory(rows)).toEqual([
      { category: "No category", items: 1, collections: 1, hours_out: 20 },
      { category: "Phone", items: 2, collections: 3, hours_out: 10.5 },
      { category: "Key", items: 1, collections: 0, hours_out: 0 },
    ].sort((a, b) => b.hours_out - a.hours_out || a.category.localeCompare(b.category)));
  });
  it("idle means no use at all, and missing items are not 'idle'", () => {
    expect(idleItems(rows).map((r) => r.name)).toEqual(["B"]);
  });
});
