import { describe, expect, it } from "vitest";
import { AUDIT_LABEL, parseAuditFilters } from "@/lib/audit";

describe("audit filters", () => {
  it("keeps valid values and silently drops anything else", () => {
    expect(parseAuditFilters({ action: "staff_created", from: "2026-12-01", to: "2026-12-31" })).toEqual({ action: "staff_created", from: "2026-12-01", to: "2026-12-31" });
    expect(parseAuditFilters({ action: "drop table", from: "yesterday", to: "2026-13-1" })).toEqual({});
    expect(parseAuditFilters({ action: ["staff_unlocked", "x"] })).toEqual({ action: "staff_unlocked" });
    expect(parseAuditFilters({})).toEqual({});
  });
});

describe("audit labels", () => {
  it("every label is plain text", () => {
    for (const [k, v] of Object.entries(AUDIT_LABEL)) { expect(k).toMatch(/^[a-z_]+$/); expect(v.length).toBeGreaterThan(5); }
  });
});
