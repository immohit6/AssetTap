import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FLAG_LABEL, flagTitle } from "@/lib/inspection-flags";

describe("review item names", () => {
  it("has a plain-English name for every kind the database can raise", () => {
    const sql = readFileSync("supabase/migrations/20270104000300_inspection_integrity.sql", "utf8");
    const check = /kind text not null check \(kind in \(([^)]*)\)\)/.exec(sql)![1]!;
    const kinds = [...check.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(kinds.length).toBe(6);
    for (const k of kinds) { expect(FLAG_LABEL[k]?.title, k).toBeTruthy(); expect(FLAG_LABEL[k]!.help.length).toBeGreaterThan(10); }
    expect(Object.keys(FLAG_LABEL).sort()).toEqual([...kinds].sort());
  });
  it("never shows a penalty word and falls back safely for an unknown kind", () => {
    expect(flagTitle("something_new")).toBe("Needs a look");
    for (const v of Object.values(FLAG_LABEL)) expect(`${v.title} ${v.help}`).not.toMatch(/fraud|cheat|fake|blame|penalt|punish/i);
  });
});
