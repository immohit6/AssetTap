import { describe, expect, it } from "vitest";
import { visibleFields, type Definition } from "@/lib/forms";

const def: Definition = { fields: [
  { key: "powers_on", label: "Powers on", type: "pass_fail", required: true },
  { key: "why", label: "Why not", type: "text", show_if: { field: "powers_on", equals: "fail" } },
  { key: "parts", label: "Parts", type: "multi_choice", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
  { key: "which", label: "Which", type: "text", show_if: { field: "parts", equals: "b" } },
  { key: "ok", label: "OK", type: "yes_no" },
  { key: "fixit", label: "Fix it", type: "text", show_if: { field: "ok", equals: false } },
  { key: "deep", label: "Deep", type: "text", show_if: { field: "why", equals: "x" } },
] };
const keys = (a: Record<string, string | boolean | number | string[]>) => visibleFields(def, a).map((f) => f.key);

describe("which fields a staff member sees", () => {
  it("starts with the fields that have no condition", () => { expect(keys({})).toEqual(["powers_on", "parts", "ok"]); });
  it("shows a follow-up only when the earlier answer matches", () => {
    expect(keys({ powers_on: "fail" })).toContain("why");
    expect(keys({ powers_on: "pass" })).not.toContain("why");
  });
  it("matches a choice inside a multi-choice answer and a boolean answer", () => {
    expect(keys({ parts: ["a", "b"] })).toContain("which");
    expect(keys({ parts: ["a"] })).not.toContain("which");
    expect(keys({ ok: false })).toContain("fixit");
    expect(keys({ ok: true })).not.toContain("fixit");
  });
  it("a field that depends on a hidden field stays hidden, even if an old answer is left behind", () => {
    expect(keys({ powers_on: "pass", why: "x" })).not.toContain("deep");
    expect(keys({ powers_on: "fail", why: "x" })).toContain("deep");
  });
});
