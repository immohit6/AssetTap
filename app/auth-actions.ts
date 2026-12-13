"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { serverEnv } from "@/lib/env";
import { logServerError } from "@/lib/log";
import type { FormState } from "@/lib/form-state";
import { forgotPasswordSchema, loginSchema, newPasswordSchema, signUpSchema } from "@/lib/validators";
import { makeIntent, parseIntentParams } from "@/lib/billing/plans";
import { requestIp, withinLimits } from "@/lib/throttle";
import { recordLegalAcceptance } from "@/lib/legal";
import { checkLegalAgreement } from "@/lib/consent";

const TOO_MANY = "Too many attempts. Please wait a few minutes and try again.";
const isSendRateLimit = (e: { code?: string; status?: number; message?: string }) => e.code === "over_email_send_rate_limit" || e.status === 429 || /rate limit|too soon|security purposes/i.test(e.message ?? "");

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Enter your email and password." };
  const ip = await requestIp();
  if (!(await withinLimits([
    { kind: "login-ip", value: ip, windowSeconds: 900, max: 30 },
    { kind: "login-email", value: parsed.data.email, windowSeconds: 900, max: 10 },
  ]))) return { error: TOO_MANY };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    if (/not confirmed/i.test(error.message)) return { error: "Please confirm your email address first. Use the link we sent you, or sign up again with the same email to get a new link." };
    return { error: "Email or password is incorrect." };
  }
  // Platform staff use the separate operator portal; their accounts can't sign in to the customer area.
  const { data: state } = await supabase.rpc("my_account_state");
  if ((state as { platform_staff_listed?: boolean } | null)?.platform_staff_listed) {
    await supabase.auth.signOut();
    return { error: "This account can't sign in here." };
  }
  redirect("/manage"); // the manager pages route each person on: second step, payment, welcome or dashboard
}

/**
 * Sign-up. An e-mail that already has an account never gets a second account or another registration e-mail:
 *  - confirmed account: the owner-approved message, with links to log in and reset the password;
 *  - unconfirmed account: a fresh confirmation link (rate limited), so an abandoned registration can be resumed;
 *  - new: the account is created with the person's name and phone kept for follow-up.
 * Revealing that an e-mail is registered is a deliberate, owner-approved trade-off for a business product; it is limited by
 * per-address and per-e-mail throttling (docs/SECURITY_REVIEW.md, "Sign-up account enumeration").
 */
export async function signUpAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your details." };
  const { email, password, fullName, phone } = parsed.data;
  const ip = await requestIp();
  if (!(await withinLimits([
    { kind: "signup-ip", value: ip, windowSeconds: 900, max: 10 },
    { kind: "signup-email", value: email, windowSeconds: 3600, max: 5 },
  ]))) return { error: TOO_MANY };

  const { data: existing, error: lookupError } = await adminClient().rpc("auth_email_status", { p_email: email });
  if (lookupError) { logServerError("signup_lookup_failed", lookupError); return { error: "We couldn't create that account just now. Please try again." }; }
  const base = serverEnv().APP_URL;
  const supabase = await createClient();
  if (existing === "confirmed") {
    return { error: "This email address is already registered. Please log in to your existing account.", ok: false, message: "existing_account" };
  }
  if (existing === "unconfirmed") {
    const { error } = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: `${base}/auth/confirm?next=/onboarding` } });
    if (error) {
      logServerError("signup_resend_failed", { code: error.code, message: error.message });
      // Never say a link was sent when it was not. A "too soon" answer means one went out a moment ago.
      return isSendRateLimit(error)
        ? { message: "We sent a confirmation link a moment ago. Please check your email (and your junk folder), or wait a minute and try again." }
        : { error: "We couldn't send the confirmation email just now. Please try again in a few minutes." };
    }
    return { message: "This email address is registered but not yet confirmed. We've sent a new confirmation link. Open it, then log in to carry on where you left off." };
  }
  // The agreement box must be ticked for the Terms and Privacy versions in force now. Checked here, not just in the browser.
  const agreement = await checkLegalAgreement(formData);
  if (agreement === "missing") return { error: "Please tick the box to agree to the Terms of Service and Privacy Policy." };
  if (agreement === "changed") return { error: "Our Terms were just updated. Please read them again, then tick the box." };
  if (agreement === "unreadable") return { error: "We couldn't check the Terms just now. Please try again in a few minutes." };
  // The website's plan choice is only a hint, kept with the new account through e-mail verification. Anything off the allow-list is dropped.
  const choice = parseIntentParams(formData.get("plan"), formData.get("interval"));
  const { data, error } = await supabase.auth.signUp({
    email, password,
    options: {
      emailRedirectTo: `${base}/auth/confirm?next=/onboarding`,
      data: { full_name: fullName, phone, ...(choice ? { plan_intent: makeIntent(choice) } : {}) },
    },
  });
  if (error) {
    logServerError("signup_failed", { code: error.code, message: error.message });
    return { error: /password/i.test(error.message) ? "Choose a stronger password (at least 10 characters, not a common one)." : "We couldn't create that account. Please try again." };
  }
  // The sign-up box records which versions were in force. Checkout asks again if this could not be recorded, so a failure here never blocks sign-up.
  if (agreement === "agreed" && data.user?.id) await recordLegalAcceptance(data.user.id, "signup");
  if (data.session) redirect("/onboarding");
  return { message: "Check your email for a confirmation link, then log in to choose your plan and pay." };
}

/** Always the same answer, whether or not the e-mail has an account. */
export async function forgotPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = forgotPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Enter your email address." };
  const ip = await requestIp();
  const done = { message: "If that email has an AssetTap account, we've sent a link to reset the password. It expires in an hour." };
  if (!(await withinLimits([
    { kind: "reset-ip", value: ip, windowSeconds: 900, max: 10 },
    { kind: "reset-email", value: parsed.data.email, windowSeconds: 3600, max: 3 },
  ]))) return done;
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, { redirectTo: `${serverEnv().APP_URL}/auth/confirm?next=/reset-password` });
  if (error) {
    logServerError("password_reset_request_failed", { code: error.code, message: error.message });
    // A "too soon" answer only exists for real accounts, so it gets the same reply as success (nothing about the account is revealed); any other failure is not hidden.
    if (!isSendRateLimit(error)) return { error: "We couldn't send the email just now. Please try again in a few minutes." };
  }
  return done;
}

/** Sets a new password for the session opened by the reset link. */
export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = newPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the new password." };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: "This reset link has expired. Ask for a new one." };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    logServerError("password_reset_failed", { code: error.code, message: error.message });
    return { error: /same|different/i.test(error.message) ? "Choose a password you haven't used for this account." : "We couldn't change the password. Please try again." };
  }
  redirect("/manage");
}

export async function logoutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
