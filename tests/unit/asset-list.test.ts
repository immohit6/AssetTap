import { describe, expect, it } from "vitest";
import { parseAssetListParams } from "@/lib/asset-list";

describe("asset list parameters", () => {
  it("accepts sensible values", () => {
    expect(parseAssetListParams({ q: "phone 3", status: "overdue", category: "Phone", page: "4" })).toEqual({ q: "phone 3", status: "overdue", category: "Phone", page: 4 });
  });
  it("falls back to no filter and page 1 for anything odd", () => {
    for (const page of ["0", "-3", "abc", "", "99999999", "1.5e3"]) expect(parseAssetListParams({ page }).page, page).toBe(page === "1.5e3" ? 1 : 1);
    expect(parseAssetListParams({ status: "drop table" }).status).toBeNull();
    expect(parseAssetListParams({}).q).toBe("");
  });
  it("strips characters that could widen a search or break the filter syntax", () => {
    expect(parseAssetListParams({ q: "100%_(a),b*\\" }).q).toBe("100 a b");
    expect(parseAssetListParams({ q: "x".repeat(200) }).q).toHaveLength(60);
  });
  it("takes the first value when a parameter repeats", () => {
    expect(parseAssetListParams({ q: ["one", "two"], page: ["2", "3"] })).toMatchObject({ q: "one", page: 2 });
  });
});
