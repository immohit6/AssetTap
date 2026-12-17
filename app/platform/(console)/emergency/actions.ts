"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

const KNOWN = [/Give a reason/, /Unknown control/, /Not authorised/];
function message(m: string | undefined): string {
  const text = m ?? "";
  if (/authenticator code again/i.test(text)) return "reauth";
  return KNOWN.some((r) => r.test(text)) ? text : "Something went wrong. Please try again.";
}
function back(error?: string, ok?: string): never {
  const path = "/platform/emergency";
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(path)}`);
  redirect(error ? `${path}?error=${encodeURIComponent(error)}` : ok ? `${path}?ok=${encodeURIComponent(ok)}` : path);
}
const REASON = z.string().trim().min(5).max(300);

/** Turn one emergency switch on or off. Owner only, fresh authenticator code, reason recorded and audited. */
export async function setControlAction(formData: FormData) {
  const p = z.object({ key: z.enum(["maintenance_mode", "registrations_paused", "optional_features_off"]), enabled: z.enum(["true", "false"]), reason: REASON }).safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_system_control_set", { p_key: p.data.key, p_enabled: p.data.enabled === "true", p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("emergency_control_failed", error); back(message(error.message)); }
  back(undefined, "Done. This is recorded. It takes effect within about ten seconds.");
}

/** Sign every manager out. Platform staff stay signed in. Staff scanning is not affected (staff have no sessions). */
export async function revokeSessionsAction(formData: FormData) {
  const p = z.object({ reason: REASON, confirm: z.literal("on") }).safeParse(Object.fromEntries(formData));
  if (!p.success) back("Tick the box and give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_revoke_manager_sessions", { p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("revoke_sessions_failed", error); back(message(error.message)); }
  back(undefined, `${Number(data ?? 0)} manager sessions ended. Managers must sign in again. This is recorded.`);
}
