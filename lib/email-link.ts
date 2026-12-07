import type { EmailOtpType } from "@supabase/supabase-js";

/**
 * Reads the query string of an email link (sign-up confirmation, invite, password reset, email change) into one
 * of three shapes. Nothing here grants access: the token or code is still checked by Supabase Auth. The parsed
 * shape only decides WHICH check runs, and the redirect target is chosen from fixed lists, never from free text.
 */
const OTP_TYPES: readonly EmailOtpType[] = ["signup", "invite", "magiclink", "recovery", "email_change", "email"];
const NEXT_PATHS = ["/onboarding", "/reset-password", "/manage", "/login"] as const;
export type NextPath = (typeof NEXT_PATHS)[number];

export type EmailLink =
  | { kind: "otp"; tokenHash: string; otpType: EmailOtpType; next: NextPath }
  | { kind: "code"; code: string; next: NextPath }
  | { kind: "invalid" };

export function parseEmailLink(params: URLSearchParams): EmailLink {
  const rawNext = params.get("next");
  const next: NextPath = NEXT_PATHS.find((p) => p === rawNext) ?? "/manage";
  const tokenHash = params.get("token_hash") ?? "";
  const otpType = OTP_TYPES.find((t) => t === params.get("type"));
  if (tokenHash.length > 0 && otpType) return { kind: "otp", tokenHash, otpType, next };
  const code = params.get("code") ?? "";
  if (code.length > 0) return { kind: "code", code, next };
  return { kind: "invalid" };
}

/**
 * Where to send the person once Supabase has accepted the link. A password-reset landing is only chosen from the
 * link type Supabase itself verified (the type is part of what verifyOtp checks), or from the fixed `next` list.
 */
export function destinationAfterVerify(link: Exclude<EmailLink, { kind: "invalid" }>): NextPath {
  if (link.kind === "otp" && link.otpType === "recovery") return "/reset-password";
  return link.next;
}
