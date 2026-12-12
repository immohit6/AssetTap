import { describe, expect, it } from "vitest";
import { safeManageReturn, withQueryParam } from "@/lib/safe-return";

describe("safeManageReturn", () => {
  it("keeps same-site manager paths", () => {
    expect(safeManageReturn("/manage", "/x")).toBe("/manage");
    expect(safeManageReturn("/manage/assets/abc-123", "/x")).toBe("/manage/assets/abc-123");
  });
  it("keeps a known equipment status filter so the list stays filtered", () => {
    expect(safeManageReturn("/manage?status=overdue", "/x")).toBe("/manage?status=overdue");
    expect(safeManageReturn("/manage/assets?status=checked_out", "/x")).toBe("/manage/assets?status=checked_out");
  });
  it("drops any other query and unknown statuses, but still returns to the page", () => {
    expect(safeManageReturn("/manage?status=bogus", "/x")).toBe("/manage");
    expect(safeManageReturn("/manage?next=https://evil.example", "/x")).toBe("/manage");
    expect(safeManageReturn("/manage?status=overdue&next=//evil.example", "/x")).toBe("/manage");
    expect(safeManageReturn("/manage?status=overdue#x", "/x")).toBe("/manage");
  });
  it("refuses open redirects and other sites", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/manage/../admin", "/platform", "javascript:alert(1)", "", "/manage%2f..", null])
      expect(safeManageReturn(bad as string | null, "/fallback")).toBe("/fallback");
  });
});

describe("withQueryParam", () => {
  it("starts a query or extends an existing one", () => {
    expect(withQueryParam("/manage", "ok", "item_returned")).toBe("/manage?ok=item_returned");
    expect(withQueryParam("/manage?status=overdue", "ok", "item_returned")).toBe("/manage?status=overdue&ok=item_returned");
  });
});
