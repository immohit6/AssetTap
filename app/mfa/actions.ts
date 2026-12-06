"use server";
import { redirect } from "next/navigation";
import { CODE_PATTERN, normaliseCode } from "@/lib/mfa";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";
import { phoneSchema } from "@/lib/validators";

export interface MfaState {
  error?: string;
  message?: string;
  /** Set while enrolling: the unconfirmed factor, and what to show so the person can add it to their app. */
  enrol?: { factorId: string; qr: string; secret: string };
}

const WRONG = "That code didn't work. Check the code in your app and that your phone's clock is correct, then try again.";
/** Where a finished second step may send someone. Anything else goes to the manager area (no open redirect). */
const NEXT = new Set(["/manage", "/platform", "/manage/account/security"]);
const nextOf = (formData: FormData) => { const n = String(formData.get("next") ?? ""); return NEXT.has(n) ? n : "/manage"; };

/** Starts (or restarts) setting up an authenticator app. Any earlier unconfirmed attempt is discarded. */
export async function startEnrolAction(): Promise<MfaState> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: factors } = await supabase.auth.mfa.listFactors();
  if ((factors?.totp ?? []).length > 0) redirect("/mfa"); // already set up: sign in with the code instead
  for (const f of factors?.all ?? []) if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app", issuer: "AssetTap" });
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
  await supabase.rpc("mfa_enrolment_completed");   // clears a forced re-enrolment after an AssetTap reset
  redirect(nextOf(formData));
}

/** The code step of signing in, for someone who already has an authenticator. Also used to confirm "it's still me" (fresh code). */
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
  redirect(nextOf(formData));
}

/** "Set up later". The database refuses it for platform staff, after a reset, and when an authenticator already exists. */
export async function snoozeMfaAction(): Promise<void> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { error } = await supabase.rpc("snooze_mfa_prompt", { p_days: 14 });
  if (error) redirect("/mfa");
  redirect("/manage");
}

/**
 * Lost authenticator: asks an authorised AssetTap service administrator to reset it. Nothing is reset automatically; the
 * administrator verifies the person's identity first (call-back to the phone on file) and every decision is audited.
 */
export async function requestRecoveryAction(_prev: MfaState, formData: FormData): Promise<MfaState> {
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 500);
  const rawPhone = String(formData.get("phone") ?? "").trim();
  const phone = rawPhone ? phoneSchema.safeParse(rawPhone) : null;
  if (reason.length < 5) return { error: "Tell us briefly what happened (at least a few words)." };
  if (phone && !phone.success) return { error: "Enter a phone number we can call you back on, or leave it blank." };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { error } = await supabase.rpc("request_mfa_recovery", { p_reason: reason, p_phone: phone?.success ? phone.data : null });
  if (error) {
    const known = /already have a request|Too many requests|no authenticator/i.test(error.message);
    if (!known) logServerError("mfa_recovery_request_failed", error);
    return { error: known ? error.message : "We couldn't send the request. Please email AssetTap support." };
  }
  return { message: "Request sent. An AssetTap service administrator will call you to confirm it's really you before resetting anything. You'll get an email when it's done." };
}
