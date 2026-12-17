"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/form-state";
import { loginSchema } from "@/lib/validators";
import { requestIp, withinLimits } from "@/lib/throttle";

const GENERIC = "Email or password is incorrect.";

/**
 * Operator sign-in. Separate from the customer login and stricter: tighter limits, and anyone who is not listed as platform
 * staff is signed straight back out with the same message as a wrong password (the attempt is logged), so the portal gives
 * nothing away. Listed staff always continue to the mandatory authenticator step.
 */
export async function platformLoginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Enter your email and password." };
  const ip = await requestIp();
  if (!(await withinLimits([
    { kind: "platform-login-ip", value: ip, windowSeconds: 900, max: 10 },
    { kind: "platform-login-email", value: parsed.data.email, windowSeconds: 900, max: 5 },
  ], { failClosed: true }))) return { error: "Too many attempts. Please wait a few minutes and try again." };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: GENERIC };
  const { data: me } = await supabase.rpc("platform_me");
  if (!(me as { listed?: boolean } | null)?.listed) {
    await supabase.rpc("platform_note_refused_signin");
    await supabase.auth.signOut();
    return { error: GENERIC };
  }
  redirect("/platform/mfa");
}
