"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

const KNOWN = [/Give a reason/, /Choose allow or deny/, /Choose 1 to 730/, /Unknown organisation/, /Unknown feature/, /cannot be switched off/, /not switched on/, /Not authorised/, /already ended/, /A note must be/];
function message(m: string | undefined): string {
  const text = m ?? "";
  if (/authenticator code again/i.test(text)) return "reauth";
  return KNOWN.some((r) => r.test(text)) ? text : "Something went wrong. Please try again.";
}
function back(org: string, error?: string, ok?: string): never {
  const path = `/platform/organisations/${org}`;
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(path)}`);
  redirect(error ? `${path}?error=${encodeURIComponent(error)}` : ok ? `${path}?ok=${encodeURIComponent(ok)}` : path);
}
const ORG = z.string().uuid();

/** An internal note about a customer. Platform staff only. Notes are kept forever and cannot be edited; never put resident or staff personal details in one. */
export async function addNoteAction(formData: FormData) {
  const p = z.object({ org: ORG, note: z.string().trim().min(3).max(1000) }).safeParse(Object.fromEntries(formData));
  const org = ORG.safeParse(formData.get("org"));
  if (!org.success) redirect("/platform");
  if (!p.success) back(org.data, "A note must be 3 to 1000 characters.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_support_note_add", { p_org: p.data.org, p_note: p.data.note });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("support_note_failed", error); back(p.data.org, message(error.message)); }
  back(p.data.org, undefined, "Note saved.");
}

/** Allow or deny one feature for a whole organisation, optionally until a number of days. Owner only; fresh authenticator code; reason recorded. */
export async function setOverrideAction(formData: FormData) {
  const org = ORG.safeParse(formData.get("org"));
  if (!org.success) redirect("/platform");
  const p = z.object({ feature: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/), mode: z.enum(["allow", "deny"]), days: z.union([z.coerce.number().int().min(1).max(730), z.literal("")]), reason: z.string().trim().min(5).max(300) })
    .safeParse(Object.fromEntries(formData));
  if (!p.success) back(org.data, "Choose a feature, allow or deny, and a reason (5 to 300 characters). Days, if given, must be 1 to 730.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_org_override_set", { p_org: org.data, p_feature: p.data.feature, p_mode: p.data.mode, p_days: p.data.days === "" ? null : Number(p.data.days), p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("org_override_failed", error); back(org.data, message(error.message)); }
  back(org.data, undefined, p.data.mode === "allow" ? "Feature allowed for this organisation. This is recorded." : "Feature blocked for this organisation. This is recorded.");
}

export async function endOverrideAction(formData: FormData) {
  const org = ORG.safeParse(formData.get("org"));
  if (!org.success) redirect("/platform");
  const p = z.object({ id: z.string().uuid(), reason: z.string().trim().min(5).max(300) }).safeParse(Object.fromEntries(formData));
  if (!p.success) back(org.data, "Give a reason (5 to 300 characters) to end an override.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_org_override_end", { p_id: p.data.id, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("org_override_end_failed", error); back(org.data, message(error.message)); }
  back(org.data, undefined, "Override ended.");
}
