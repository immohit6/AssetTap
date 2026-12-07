import { describe, expect, it } from "vitest";
import { addField, asDefinition, describeField, keyFromLabel, moveField, parseOptions, removeField, STARTER_DEFINITION, type Definition, type NewFieldInput } from "@/lib/forms";

const input = (o: Partial<NewFieldInput>): NewFieldInput => ({ label: "A field", type: "text", required: false, help: "", options: "", min: "", max: "", showField: "", showEquals: "", ...o });
const d = (r: Definition | string) => { if (typeof r === "string") throw new Error(r); return r; };

describe("template builder helpers", () => {
  it("makes short unique keys from labels", () => {
    expect(keyFromLabel("Is the screen cracked?", [])).toBe("is_the_screen_cracked");
    expect(keyFromLabel("Notes", ["notes"])).toBe("notes_2");
    expect(keyFromLabel("123", [])).toBe("f_123");
    expect(keyFromLabel("???", [])).toBe("field");
    expect(keyFromLabel("x".repeat(80), []).length).toBeLessThanOrEqual(30);
    expect(keyFromLabel("Notes", ["notes", "notes_2"])).toBe("notes_3");
  });
  it("parses choices from commas or lines and keeps values unique", () => {
    expect(parseOptions("Full, Half\nLow")).toEqual([{ value: "full", label: "Full" }, { value: "half", label: "Half" }, { value: "low", label: "Low" }]);
    expect(parseOptions("A, a, A!").map((o) => o.value)).toEqual(["a", "a_2", "a_3"]);
    expect(parseOptions(Array.from({ length: 30 }, (_, i) => `o${i}`).join(",")).length).toBe(20);
  });
  it("adds fields, with a rule that depends on an earlier field", () => {
    let def = d(addField(STARTER_DEFINITION, input({ label: "Works?", type: "yes_no", required: true })));
    def = d(addField(def, input({ label: "What is wrong?", type: "long_text", showField: "works", showEquals: "no" })));
    expect(def.fields[2]).toMatchObject({ key: "what_is_wrong", show_if: { field: "works", equals: false } });
    def = d(addField(def, input({ label: "Pick", type: "single_choice", options: "One, Two" })));
    def = d(addField(def, input({ label: "Why two", showField: "pick", showEquals: "two" })));
    expect(def.fields.at(-1)!.show_if).toEqual({ field: "pick", equals: "two" });
  });
  it("says what to fix instead of building a bad field", () => {
    expect(addField(STARTER_DEFINITION, input({ label: "  " }))).toMatch(/label/);
    expect(addField(STARTER_DEFINITION, input({ type: "single_choice", options: "Only one" }))).toMatch(/two choices/);
    expect(addField(STARTER_DEFINITION, input({ type: "number", min: "abc" }))).toMatch(/numbers/);
    expect(addField(STARTER_DEFINITION, input({ showField: "nope", showEquals: "x" }))).toMatch(/above/);
    expect(addField(STARTER_DEFINITION, input({ showField: "notes", showEquals: "x" }))).toMatch(/yes\/no, pass\/fail or choice/);
    const yn = d(addField({ fields: [] }, input({ label: "Ok", type: "yes_no" })));
    expect(addField(yn, input({ showField: "ok", showEquals: "maybe" }))).toMatch(/yes or no/);
    const full = { fields: Array.from({ length: 40 }, (_, i) => ({ key: `f${i}`, label: "x", type: "text" as const })) };
    expect(addField(full, input({}))).toMatch(/40/);
  });
  it("removing a field removes what depended on it, through a chain", () => {
    let def = d(addField({ fields: [] }, input({ label: "A", type: "yes_no" })));
    def = d(addField(def, input({ label: "B", type: "yes_no", showField: "a", showEquals: "yes" })));
    def = d(addField(def, input({ label: "C", showField: "b", showEquals: "yes" })));
    def = d(addField(def, input({ label: "D" })));
    expect(removeField(def, "a").fields.map((f) => f.key)).toEqual(["d"]);
    expect(removeField(def, "c").fields.map((f) => f.key)).toEqual(["a", "b", "d"]);
  });
  it("never lets a field move above the one its rule depends on", () => {
    let def = d(addField({ fields: [] }, input({ label: "A", type: "yes_no" })));
    def = d(addField(def, input({ label: "B", showField: "a", showEquals: "yes" })));
    def = d(addField(def, input({ label: "C" })));
    expect(moveField(def, "b", "up")).toBeNull();
    expect(moveField(def, "a", "down")).toBeNull();
    expect(moveField(def, "a", "up")).toBeNull();
    expect(moveField(def, "c", "down")).toBeNull();
    expect(moveField(def, "c", "up")!.fields.map((f) => f.key)).toEqual(["a", "c", "b"]);
  });
  it("describes fields in plain English", () => {
    const def = d(addField(d(addField({ fields: [] }, input({ label: "Ok", type: "pass_fail", required: true }))), input({ label: "Why", showField: "ok", showEquals: "fail" })));
    expect(describeField(def.fields[0]!, def.fields)).toBe("Pass or fail, required");
    expect(describeField(def.fields[1]!, def.fields)).toBe('Short answer, optional, only if "Ok" is fail');
  });
  it("treats an unexpected shape as an empty form", () => {
    expect(asDefinition(null)).toEqual({ fields: [] });
    expect(asDefinition({ fields: "x" })).toEqual({ fields: [] });
    expect(asDefinition(STARTER_DEFINITION)).toBe(STARTER_DEFINITION);
  });
});
