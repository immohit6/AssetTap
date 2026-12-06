import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

export const dynamic = "force-dynamic";
const TYPES: EmailOtpType[] = ["signup", "invite", "magiclink", "recovery", "email_change", "email"];
const NEXT = ["/onboarding", "/reset-password", "/manage", "/login"];

/**
 * Where links in AssetTap e-mails land (confirm account, reset password, change e-mail). Accepts the token-hash style used by the
 * AssetTap templates and the code style of the default templates. Only known internal pages can be the destination (no open redirect).
 * Tokens are never logged.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const nextParam = url.searchParams.get("next") ?? "/manage";
  const next = NEXT.includes(nextParam) ? nextParam : "/manage";
  const supabase = await createClient();
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const code = url.searchParams.get("code");
  let ok = false;
  if (tokenHash && type && TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    ok = !error;
    if (error) logServerError("email_link_verify_failed", { code: error.code, message: error.message });
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
    if (error) logServerError("email_link_exchange_failed", { code: error.code, message: error.message });
  }
  const dest = request.nextUrl.clone();
  dest.search = "";
  if (ok) {
    dest.pathname = type === "recovery" ? "/reset-password" : next;
  } else {
    dest.pathname = "/login";
    dest.searchParams.set("link", "expired");
  }
  return NextResponse.redirect(dest);
}
