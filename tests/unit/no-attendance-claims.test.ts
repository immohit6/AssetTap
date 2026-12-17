import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Audit finding 14: a scanned QR label shows which item a page was opened from, not that anyone was physically there (labels can be photographed).
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? (n === "node_modules" || n === ".next" ? [] : walk(p)) : /\.(tsx?|md)$/.test(n) ? [p] : []; });
describe("integrity indicators are not presented as proof of attendance", () => {
  const files = [...walk("app"), ...walk("components"), ...walk("lib")];
  it("no screen or comment calls a label scan 'the proof' of being on site or at the item", () => {
    const bad = files.filter((f) => /scanning the label is the proof|scanned at the item/i.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
