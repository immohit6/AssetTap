import { describe, expect, it } from "vitest";
import { MAX_ASSET_ROWS, parseAssetRows, revalidateAssetRows } from "@/lib/asset-import";

describe("parseAssetRows", () => {
  it("reads names and optional categories, finding columns by header", () => {
    const r = parseAssetRows([["Item", "Type", "Notes"], ["Ward phone 1", "Phone", "x"], ["  Radio   A ", "", "y"]]);
    expect(r.issueCount).toBe(0);
    expect(r.rows).toEqual([{ name: "Ward phone 1", category: "Phone" }, { name: "Radio A", category: "" }]);
    expect(parseAssetRows([["Name"], ["Only names"]]).rows).toEqual([{ name: "Only names", category: "" }]);
  });

  it("skips blank rows and leading blank lines", () => {
    expect(parseAssetRows([[], ["", ""], ["Name", "Category"], ["A", "x"], ["", ""], ["B", "y"], ["", ""]]).rows).toHaveLength(2);
  });

  it("any problem blocks the whole import and returns no rows", () => {
    for (const [grid, message] of [
      [[], /empty/], [[["Foo", "Bar"], ["x", "y"]], /Couldn't find the columns/], [[["Name"]], /no items/],
      [[["Name"], ["ok"], [""], ["=SUM(A1)"]], /start with/], [[["Name"], ["@cmd"]], /start with/],
      [[["Name"], ["x".repeat(121)]], /120/], [[["Name", "Category"], ["ok", "c".repeat(61)]], /60/],
      [[["Name"], ["bad\u0007"]], /hidden/], [[["Name"], [new Date()]], /date/],
      [[["Name", "Category"], ["Phone 1", "Phone"], ["phone 1", "PHONE"]], /already listed/],
    ] as [unknown[][], RegExp][]) {
      const r = parseAssetRows(grid as never);
      expect(r.rows, String(message)).toEqual([]);
      expect(r.issues.map((i) => i.message).join(" "), String(message)).toMatch(message);
    }
  });

  it("the same name in different categories is fine", () => {
    expect(parseAssetRows([["Name", "Category"], ["Spare", "Phone"], ["Spare", "Radio"]]).rows).toHaveLength(2);
  });

  it("limits the rows and the number of problems shown", () => {
    const tooMany = [["Name"], ...Array.from({ length: MAX_ASSET_ROWS + 1 }, (_, i) => [`A${i}`])];
    expect(parseAssetRows(tooMany).issues[0]!.message).toMatch(/Too many rows/);
    expect(parseAssetRows([["Name"], ...Array.from({ length: MAX_ASSET_ROWS }, (_, i) => [`A${i}`])]).rows).toHaveLength(MAX_ASSET_ROWS);
    const bad = parseAssetRows([["Name"], ...Array.from({ length: 100 }, () => ["=x"])]);
    expect(bad.issueCount).toBe(100);
    expect(bad.issues).toHaveLength(25);
  });
});

describe("revalidateAssetRows (the browser is never trusted)", () => {
  it("accepts well-formed rows and rejects everything else", () => {
    expect(revalidateAssetRows([{ name: "A", category: "x" }]).rows).toEqual([{ name: "A", category: "x" }]);
    for (const raw of [null, "x", {}, 5, [{ name: 5 }], [{ name: "=evil" }], [{}], [null], [{ name: "ok" }, { name: "OK" }]]) {
      expect(revalidateAssetRows(raw).rows, JSON.stringify(raw)).toEqual([]);
    }
  });
});

describe("fuzz: arbitrary grids never throw and never produce an unsafe row", () => {
  const junk = ["", " ", "=1+1", "@x", "\u0000", "\n", "name", "Name", "category", "a".repeat(200), "é", "😀", "-5", "+61", "A", "a", " A ", "null", "undefined"];
  const cell = (n: number): unknown => {
    switch (n % 7) { case 0: return null; case 1: return undefined; case 2: return junk[n % junk.length]; case 3: return n; case 4: return new Date(n * 1e9); case 5: return n % 2 === 0; default: return [n]; }
  };
  it("holds for 2,000 random grids", () => {
    let seed = 12345;
    const rnd = (m: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % m; };
    for (let t = 0; t < 2000; t++) {
      const rows = rnd(8), cols = rnd(5);
      const grid = Array.from({ length: rows }, () => (rnd(10) === 0 ? (cell(rnd(100)) as never) : Array.from({ length: cols }, () => cell(rnd(100)))));
      if (rnd(2)) grid.unshift([junk[rnd(junk.length)]!, junk[rnd(junk.length)]!] as never);
      if (rnd(2)) grid.unshift(["Name", "Category"] as never);
      const r = parseAssetRows(grid as never);
      for (const row of r.rows) {
        expect(row.name.length).toBeGreaterThan(0);
        expect(row.name.length).toBeLessThanOrEqual(120);
        expect(row.category.length).toBeLessThanOrEqual(60);
        expect(`${row.name}${row.category}`).not.toMatch(/[\u0000-\u001f\u007f]/);
        expect(row.name).not.toMatch(/^[=@]/);
        expect(row.category).not.toMatch(/^[=@]/);
      }
      expect(r.issueCount > 0 ? r.rows.length : 1).toBe(r.issueCount > 0 ? 0 : 1);
    }
  });
});
