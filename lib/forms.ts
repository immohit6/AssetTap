/** Pure helpers for the template builder pages: field types, building and changing a definition from form input. The database has the final say (strict rules). */
export type FieldType = "text" | "long_text" | "number" | "yes_no" | "pass_fail" | "single_choice" | "multi_choice" | "date" | "rating";
export interface FieldOption { value: string; label: string }
export interface Field {
  key: string; label: string; type: FieldType; required?: boolean; help?: string; options?: FieldOption[]; min?: number; max?: number;
  show_if?: { field: string; equals: string | boolean };
}
export interface Definition { fields: Field[] }

export const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: "text", label: "Short answer" }, { value: "long_text", label: "Long answer" }, { value: "number", label: "Number" },
  { value: "yes_no", label: "Yes or no" }, { value: "pass_fail", label: "Pass or fail" }, { value: "single_choice", label: "Pick one" },
  { value: "multi_choice", label: "Pick any" }, { value: "date", label: "Date" }, { value: "rating", label: "Rating (1 to 5)" },
];
export const TYPE_LABEL = Object.fromEntries(FIELD_TYPES.map((t) => [t.value, t.label])) as Record<FieldType, string>;
export const KINDS = [
  { value: "inspection", label: "Inspection" }, { value: "checklist", label: "Checklist" }, { value: "task", label: "Task" }, { value: "fault_report", label: "Fault report" },
] as const;
export const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.value, k.label])) as Record<string, string>;

export const STARTER_DEFINITION: Definition = { fields: [{ key: "notes", label: "Notes", type: "long_text" }] };

/** A short key from a label: "Is the screen cracked?" -> "is_the_screen_cracked". Made unique among the keys already used. */
export function keyFromLabel(label: string, used: string[]): string {
  let base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24);
  if (!/^[a-z]/.test(base)) base = `f_${base}`.replace(/_+$/, "");
  if (base === "f") base = "field";
  let key = base, n = 1;
  while (used.includes(key)) { n += 1; key = `${base.slice(0, 26)}_${n}`; }
  return key;
}

/** "Small, Medium, Large" or one per line -> choices. Values are made from the labels. */
export function parseOptions(text: string): FieldOption[] {
  const labels = text.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean).slice(0, 20);
  const used: string[] = [];
  return labels.map((label) => {
    const value = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 26) || "option";
    let v = value, n = 1;
    while (used.includes(v)) { n += 1; v = `${value}_${n}`; }
    used.push(v);
    return { value: v, label: label.slice(0, 80) };
  });
}

export interface NewFieldInput { label: string; type: FieldType; required: boolean; help: string; options: string; min: string; max: string; showField: string; showEquals: string }

/** Add a field at the end. The "show only if" rule is built from the earlier field's kind. Returns the new definition, or a sentence saying what to fix. */
export function addField(def: Definition, input: NewFieldInput): Definition | string {
  if (def.fields.length >= 40) return "A form can have up to 40 fields.";
  const label = input.label.trim();
  if (!label) return "Give the field a label.";
  const field: Field = { key: keyFromLabel(label, def.fields.map((f) => f.key)), label: label.slice(0, 120), type: input.type };
  if (input.required) field.required = true;
  if (input.help.trim()) field.help = input.help.trim().slice(0, 200);
  if (input.type === "single_choice" || input.type === "multi_choice") {
    field.options = parseOptions(input.options);
    if (field.options.length < 2) return "Give at least two choices, separated by commas or new lines.";
  }
  if (input.type === "number" || input.type === "rating") {
    for (const [k, raw] of [["min", input.min], ["max", input.max]] as const) {
      if (raw.trim() === "") continue;
      const n = Number(raw);
      if (!Number.isFinite(n)) return "The minimum and maximum must be numbers.";
      field[k] = n;
    }
  }
  if (input.showField) {
    const ref = def.fields.find((f) => f.key === input.showField);
    if (!ref) return "Choose a field above to depend on.";
    const eq = input.showEquals;
    if (ref.type === "yes_no") { if (eq !== "yes" && eq !== "no") return "Choose yes or no for the rule."; field.show_if = { field: ref.key, equals: eq === "yes" }; }
    else if (ref.type === "pass_fail") { if (eq !== "pass" && eq !== "fail") return "Choose pass or fail for the rule."; field.show_if = { field: ref.key, equals: eq }; }
    else if (ref.type === "single_choice" || ref.type === "multi_choice") {
      if (!ref.options?.some((o) => o.value === eq)) return "Choose one of that field's choices for the rule.";
      field.show_if = { field: ref.key, equals: eq };
    } else return "A rule can only depend on a yes/no, pass/fail or choice field.";
  }
  return { fields: [...def.fields, field] };
}

/** Remove a field. Anything that depended on it (directly or through a chain) goes too, so no rule is left pointing at nothing. */
export function removeField(def: Definition, key: string): Definition {
  const gone = new Set([key]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of def.fields) if (!gone.has(f.key) && f.show_if && gone.has(f.show_if.field)) { gone.add(f.key); changed = true; }
  }
  return { fields: def.fields.filter((f) => !gone.has(f.key)) };
}

/** Move a field up or down. A field can never move above the field its rule depends on, nor below one that depends on it (returns null then). */
export function moveField(def: Definition, key: string, dir: "up" | "down"): Definition | null {
  const i = def.fields.findIndex((f) => f.key === key);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= def.fields.length) return null;
  const fields = [...def.fields];
  [fields[i], fields[j]] = [fields[j]!, fields[i]!];
  const pos = new Map(fields.map((f, n) => [f.key, n]));
  for (const f of fields) if (f.show_if && (pos.get(f.show_if.field) ?? -1) >= pos.get(f.key)!) return null;
  return { fields };
}

/** Plain-English line for a field, for the builder and the preview. */
export function describeField(f: Field, all: Field[]): string {
  const bits = [TYPE_LABEL[f.type], f.required ? "required" : "optional"];
  if (f.options?.length) bits.push(f.options.map((o) => o.label).join(" / "));
  if ((f.type === "number" || f.type === "rating") && (f.min !== undefined || f.max !== undefined)) bits.push(`${f.min ?? "any"} to ${f.max ?? "any"}`);
  if (f.show_if) {
    const ref = all.find((x) => x.key === f.show_if!.field);
    const eq = f.show_if.equals;
    const shown = typeof eq === "boolean" ? (eq ? "yes" : "no") : (ref?.options?.find((o) => o.value === eq)?.label ?? String(eq));
    bits.push(`only if "${ref?.label ?? f.show_if.field}" is ${shown}`);
  }
  return bits.join(", ");
}

/** Safe parse of what the database returned. Anything unexpected becomes an empty form rather than a crash. */
export function asDefinition(v: unknown): Definition {
  if (v && typeof v === "object" && Array.isArray((v as { fields?: unknown }).fields)) return v as Definition;
  return { fields: [] };
}

/** Which fields are showing for the answers so far (the same rule as the database: a field shows only if an earlier answer matches). */
export function visibleFields(def: Definition, answers: Record<string, string | boolean | number | string[]>): Field[] {
  const shown = new Set<string>();
  const out: Field[] = [];
  for (const f of def.fields) {
    if (f.show_if) {
      const v = answers[f.show_if.field];
      const ok = shown.has(f.show_if.field) && v !== undefined && (v === f.show_if.equals || (Array.isArray(v) && v.includes(f.show_if.equals as string)));
      if (!ok) continue;
    }
    shown.add(f.key);
    out.push(f);
  }
  return out;
}
