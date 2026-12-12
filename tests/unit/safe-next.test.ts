import { describe, expect, it } from "vitest";
import { safeNext, safePlatformNext } from "@/lib/safe-next";

describe("redirect targets after sign-in (no open redirect)", () => {
  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/manage/../../etc", "/manage?x=//evil", "javascript:alert(1)", "/MANAGE", "/manage//evil.example", "/manage/a/b/c/d", " /manage", "/manage\n", "", "/login", "/api/x"])("rejects %j", (v) => {
    expect(safeNext(v, "/manage")).toBe("/manage");
    expect(safePlatformNext(v, "/platform")).toBe("/platform");
  });
  it("accepts the manager and operator pages, including an organisation page", () => {
    expect(safeNext("/manage/tasks", "/x")).toBe("/manage/tasks");
    expect(safeNext("/platform/organisations/11111111-1111-4111-8111-111111111111", "/x")).toBe("/platform/organisations/11111111-1111-4111-8111-111111111111");
    expect(safePlatformNext("/platform/audit", "/x")).toBe("/platform/audit");
    expect(safePlatformNext("/manage", "/x")).toBe("/x");   // operator code step never leads into the manager area
  });
  it("ignores non-strings and very long values", () => {
    expect(safeNext(null, "/manage")).toBe("/manage");
    expect(safeNext(`/manage/${"a".repeat(300)}`, "/manage")).toBe("/manage");
  });
});
