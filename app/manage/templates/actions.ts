"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";
import { addField, asDefinition, moveField, removeField, STARTER_DEFINITION, type FieldType } from "@/lib/forms";
import { uuidSchema } from "@/lib/validators";

/** The same actions serve the manager pages and the platform owner's pages. The database decides who may do what; `where` only picks where to go back to. */
const WHERE = { manage: "/manage/templates", platform: "/platform/templates" } as const;
const whereSchema = z.enum(["manage", "platform"]);

const KNOWN = [
  /Give the template a name/, /Give the template a category/, /description is up to/, /Choose what the template is for/, /not part of this facility/, /up to 50 templates/, /too many versions/,
  /already archived/, /not archived/, /is archived/, /no draft to publish/, /Unknown template/, /Not authorised/,
  /The form must be/, /A form needs/, /Field .* (is not valid|needs|has|cannot|:)/, /Field "/, /Two fields share/, /Two choices/, /A choice in/,
];
function message(m: string | undefined): string {
  const text = m ?? "";
  if (/authenticator code again/i.test(text)) return "reauth";
  if (/Not authorised/i.test(text)) return "You don't have access to that.";
  if (/subscription is not active/i.test(text)) return "Your AssetTap subscription is not active. Please complete your payment to access your account.";
  return KNOWN.some((r) => r.test(text)) ? text : "Something went wrong. Please try again.";
}
function go(where: keyof typeof WHERE, path: string, error?: string, ok?: string): never {
  const base = `${WHERE[where]}${path}`;
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(base)}`);
  const sep = base.includes("?") ? "&" : "?";
  redirect(error ? `${base}${sep}error=${encodeURIComponent(error)}` : ok ? `${base}${sep}ok=${encodeURIComponent(ok)}` : base);
}
function fail(where: keyof typeof WHERE, path: string, error: { message?: string }): never {
  const m = message(error.message);
  if (m.startsWith("Something")) logServerError("form_template_failed", error);
  return go(where, path, m);
}

const create = z.object({
  where: whereSchema, facility: z.union([uuidSchema, z.literal("")]), kind: z.enum(["inspection", "task", "checklist", "fault_report"]),
  category: z.string().trim().min(2).max(40), name: z.string().trim().min(3).max(80), description: z.string().trim().max(300),
});

export async function createTemplateAction(formData: FormData) {
  const p = create.safeParse(Object.fromEntries(formData));
  const where = whereSchema.catch("manage").parse(formData.get("where"));
  if (!p.success) go(where, "", "Give the template a name (3 to 80 characters), a category and choose what it is for.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("form_template_create", {
    p_facility: p.data.where === "platform" || p.data.facility === "" ? null : p.data.facility, p_kind: p.data.kind, p_category: p.data.category,
    p_name: p.data.name, p_description: p.data.description, p_definition: STARTER_DEFINITION,
  });
  if (error) fail(where, "", error);
  go(where, `/${String(data)}`, undefined, "The template is created as a draft. Add its fields, then publish it.");
}

/** Load the draft (or else the newest published version) to change. Returns the definition and the template's details. */
async function load(templateId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("form_template_get", { p_template: templateId });
  if (error || !data) return { supabase, error: error ?? { message: "Unknown template" } };
  const t = data as { name: string; description: string; category: string; versions: { status: string; definition: unknown }[] };
  const v = t.versions.find((x) => x.status === "draft") ?? t.versions.find((x) => x.status === "published");
  return { supabase, t, def: asDefinition(v?.definition) };
}

async function saveDef(where: keyof typeof WHERE, id: string, def: ReturnType<typeof asDefinition>, ok: string) {
  const l = await load(id);
  if ("error" in l && l.error) return fail(where, `/${id}`, l.error);
  const { error } = await l.supabase.rpc("form_template_save_draft", { p_template: id, p_name: l.t!.name, p_description: l.t!.description, p_category: l.t!.category, p_definition: def });
  if (error) fail(where, `/${id}`, error);
  go(where, `/${id}`, undefined, ok);
}

const ids = z.object({ where: whereSchema, id: uuidSchema });

export async function saveDetailsAction(formData: FormData) {
  const p = ids.extend({ name: z.string().trim().min(3).max(80), category: z.string().trim().min(2).max(40), description: z.string().trim().max(300) }).safeParse(Object.fromEntries(formData));
  const where = whereSchema.catch("manage").parse(formData.get("where"));
  const id = uuidSchema.safeParse(formData.get("id"));
  if (!p.success || !id.success) go(where, id.success ? `/${id.data}` : "", "Give the template a name (3 to 80 characters) and a category.");
  const l = await load(p.data.id);
  if ("error" in l && l.error) return fail(where, `/${p.data.id}`, l.error);
  const { error } = await l.supabase.rpc("form_template_save_draft", { p_template: p.data.id, p_name: p.data.name, p_description: p.data.description, p_category: p.data.category, p_definition: l.def });
  if (error) fail(where, `/${p.data.id}`, error);
  go(where, `/${p.data.id}`, undefined, "The details are saved in the draft.");
}

const FIELD_TYPE = z.enum(["text", "long_text", "number", "yes_no", "pass_fail", "single_choice", "multi_choice", "date", "rating"]);
export async function addFieldAction(formData: FormData) {
  const p = ids.extend({
    label: z.string().trim().min(1).max(120), type: FIELD_TYPE, help: z.string().trim().max(200), options: z.string().max(2000), min: z.string().max(12), max: z.string().max(12),
    showField: z.string().max(30), showEquals: z.string().max(30),
  }).safeParse({ ...Object.fromEntries(formData), help: formData.get("help") ?? "", options: formData.get("options") ?? "", min: formData.get("min") ?? "", max: formData.get("max") ?? "", showField: formData.get("showField") ?? "", showEquals: formData.get("showEquals") ?? "" });
  const where = whereSchema.catch("manage").parse(formData.get("where"));
  const id = uuidSchema.safeParse(formData.get("id"));
  if (!p.success) return go(where, id.success ? `/${id.data}` : "", "Give the field a label and choose its type.");
  const l = await load(p.data.id);
  if ("error" in l && l.error) return fail(where, `/${p.data.id}`, l.error);
  const next = addField(l.def!, { label: p.data.label, type: p.data.type as FieldType, required: formData.get("required") === "on", help: p.data.help, options: p.data.options, min: p.data.min, max: p.data.max, showField: p.data.showField, showEquals: p.data.showEquals });
  if (typeof next === "string") return go(where, `/${p.data.id}`, next);
  return saveDef(where, p.data.id, next, "The field is added to the draft.");
}

export async function removeFieldAction(formData: FormData) {
  const p = ids.extend({ key: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/) }).safeParse(Object.fromEntries(formData));
  const where = whereSchema.catch("manage").parse(formData.get("where"));
  if (!p.success) return go(where, "", "That field could not be found.");
  const l = await load(p.data.id);
  if ("error" in l && l.error) return fail(where, `/${p.data.id}`, l.error);
  const next = removeField(l.def!, p.data.key);
  if (next.fields.length === 0) return go(where, `/${p.data.id}`, "A form needs at least one field.");
  return saveDef(where, p.data.id, next, "The field is removed from the draft (and any field that only showed because of it).");
}

export async function moveFieldAction(formData: FormData) {
  const p = ids.extend({ key: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/), dir: z.enum(["up", "down"]) }).safeParse(Object.fromEntries(formData));
  const where = whereSchema.catch("manage").parse(formData.get("where"));
  if (!p.success) return go(where, "", "That field could not be found.");
  const l = await load(p.data.id);
  if ("error" in l && l.error) return fail(where, `/${p.data.id}`, l.error);
  const next = moveField(l.def!, p.data.key, p.data.dir);
  if (!next) return go(where, `/${p.data.id}`, "That field cannot move there, because another field depends on its position.");
  return saveDef(where, p.data.id, next, "The order is saved in the draft.");
}

export async function publishAction(formData: FormData) {
  const p = ids.safeParse(Object.fromEntries(formData));
  const where = whereSchema.catch("manage").parse(formData.get("where"));
  if (!p.success) return go(where, "", "That template could not be found.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("form_template_publish", { p_template: p.data.id });
  if (error) fail(where, `/${p.data.id}`, error);
  go(where, `/${p.data.id}`, undefined, `Version ${String(data)} is published. It is now the one new forms use; earlier versions keep what they recorded.`);
}

export async function archiveAction(formData: FormData) {
  const p = ids.extend({ archived: z.enum(["true", "false"]) }).safeParse(Object.fromEntries(formData));
  const where = whereSchema.catch("manage").parse(formData.get("where"));
  if (!p.success) return go(where, "", "That template could not be found.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("form_template_set_archived", { p_template: p.data.id, p_archived: p.data.archived === "true" });
  if (error) fail(where, `/${p.data.id}`, error);
  go(where, `/${p.data.id}`, undefined, p.data.archived === "true" ? "The template is archived." : "The template is restored.");
}

export async function copyAction(formData: FormData) {
  const p = ids.extend({ facility: uuidSchema, name: z.string().trim().min(3).max(80) }).safeParse(Object.fromEntries(formData));
  const where = whereSchema.catch("manage").parse(formData.get("where"));
  if (!p.success) return go(where, "", "Give the copy a name (3 to 80 characters).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("form_template_copy", { p_template: p.data.id, p_facility: p.data.facility, p_name: p.data.name });
  if (error) fail(where, "", error);
  go(where, `/${String(data)}`, undefined, "A copy is ready as a draft. Change it, then publish it.");
}
