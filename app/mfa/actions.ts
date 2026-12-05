"use server";
import { redirect } from "next/navigation";
import { CODE_PATTERN, normaliseCode } from "@/lib/mfa";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

export interface MfaState {
  error?: string;
  /** Set while enrolling: the unconfirmed factor, and what to show so the person can add it to their app. */
  enrol?: { factorId: string; qr: string; secret: string };
}

const WRONG = "That code didn't work. Check the code in your app and that your phone's clock is correct, then try again.";

/** Starts (or restarts) setting up an authenticator app. Any earlier unconfirmed attempt is discarded. */
export async function startEnrolAction(): Promise<MfaState> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: factors } = await supabase.auth.mfa.listFactors();
  if ((factors?.totp ?? []).length > 0) redirect("/mfa"); // already set up: sign in with the code instead
  for (const f of factors?.all ?? []) if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app" });
  if (error || !data) {
    logServerError("mfa_enrol_start_failed", error);
    return { error: "We couldn't start the set-up. Please try again." };
  }
  return { enrol: { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret } };
}

/** Confirms the first code from the new authenticator app, which finishes set-up and signs this session in fully. */
export async function confirmEnrolAction(prev: MfaState, formData: FormData): Promise<MfaState> {
  const code = normaliseCode(String(formData.get("code") ?? ""));
  const factorId = String(formData.get("factorId") ?? "");
  if (!CODE_PATTERN.test(code)) return { ...prev, error: "Enter the 6 digits from your app." };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) { logServerError("mfa_enrol_verify_failed", error); return { ...prev, error: WRONG }; }
  redirect("/manage");
}

/** The code step of signing in, for someone who already has an authenticator. */
export async function challengeAction(_prev: MfaState, formData: FormData): Promise<MfaState> {
  const code = normaliseCode(String(formData.get("code") ?? ""));
  if (!CODE_PATTERN.test(code)) return { error: "Enter the 6 digits from your app." };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.totp?.[0];
  if (!factor) redirect("/mfa");
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) { logServerError("mfa_challenge_failed", error); return { error: WRONG }; }
  redirect("/manage");
}
