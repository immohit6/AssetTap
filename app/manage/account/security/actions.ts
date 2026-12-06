"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

/**
 * Turns two-step sign-in off. Allowed for customer managers (it is optional for them) but only from a session that has just
 * used the code: Supabase itself refuses to remove a verified authenticator without a signed-in-with-code session, and the
 * database refuses this for anyone for whom it is mandatory (platform staff, or after an AssetTap reset).
 */
export async function removeAuthenticatorAction() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: sec } = await supabase.rpc("my_security");
  if ((sec as { mfa_mandatory?: boolean } | null)?.mfa_mandatory) redirect("/manage/account/security?error=mandatory");
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.totp ?? []) {
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    if (error) { logServerError("mfa_unenrol_failed", error); redirect("/manage/account/security?error=failed"); }
  }
  await supabase.auth.refreshSession();
  redirect("/manage/account/security?ok=removed");
}
