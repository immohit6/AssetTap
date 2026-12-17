"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";
import { EDITABLE_KINDS } from "@/lib/notifications/templates";
import { wordingError } from "@/lib/notifications/wording";

const PATH = "/platform/email-wording";
const KNOWN = [/subject must be/, /opening text must be/, /one line/, /Web links/, /not a placeholder/, /Curly brackets/, /not allowed/, /cannot be changed/, /already uses the built-in/, /Give a reason/, /Not authorised/];
function message(m: string | undefined): string {
  const text = m ?? "";
  if (/authenticator code again/i.test(text)) return "reauth";
  return KNOWN.some((r) => r.test(text)) ? text : "Something went wrong. Please try again.";
}
function back(error?: string, ok?: string): never {
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(PATH)}`);
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : ok ? `${PATH}?ok=${encodeURIComponent(ok)}` : PATH);
}
const kind = z.enum(EDITABLE_KINDS);
const reason = z.string().trim().min(5).max(300);

export async function saveWordingAction(formData: FormData) {
  const p = z.object({ kind, subject: z.string().trim().min(3).max(120), intro: z.string().trim().min(10).max(600), reason }).safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a subject (3 to 120 characters), opening text (10 to 600 characters) and a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_notification_template_save", { p_kind: p.data.kind, p_subject: p.data.subject, p_intro: p.data.intro, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("notification_wording_failed", error); back(message(error.message)); }
  back(undefined, "The wording is saved. It is used for new e-mails from now on.");
}

/** Shows how a wording would look, with invented example facts. Nothing is saved and nothing is sent. */
export async function previewWordingAction(formData: FormData) {
  const p = z.object({ kind, subject: z.string().trim().max(120), intro: z.string().trim().max(600) }).safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a subject and opening text to preview.");
  const err = wordingError(p.data.subject, p.data.intro);
  if (err) back(err);
  redirect(`${PATH}?preview=${p.data.kind}&ps=${encodeURIComponent(p.data.subject)}&pi=${encodeURIComponent(p.data.intro)}#preview`);
}

export async function resetWordingAction(formData: FormData) {
  const p = z.object({ kind, reason }).safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_notification_template_reset", { p_kind: p.data.kind, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("notification_wording_failed", error); back(message(error.message)); }
  back(undefined, "Back to the built-in wording.");
}
