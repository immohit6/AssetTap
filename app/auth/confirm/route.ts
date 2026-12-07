import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";
import { destinationAfterVerify, parseEmailLink, type EmailLink } from "@/lib/email-link";

export const dynamic = "force-dynamic";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Asks Supabase Auth to check the link. Returns true only when Supabase accepted it. */
async function completeEmailLink(supabase: Supabase, link: Exclude<EmailLink, { kind: "invalid" }>): Promise<boolean> {
  const { error } =
    link.kind === "otp"
      ? await supabase.auth.verifyOtp({ type: link.otpType, token_hash: link.tokenHash })
      : await supabase.auth.exchangeCodeForSession(link.code);
  if (error) logServerError(link.kind === "otp" ? "email_link_verify_failed" : "email_link_exchange_failed", { code: error.code, message: error.message });
  return !error;
}

export async function GET(request: NextRequest) {
  const link = parseEmailLink(request.nextUrl.searchParams);
  const dest = request.nextUrl.clone();
  dest.search = "";
  const accepted = link.kind === "invalid" ? false : await completeEmailLink(await createClient(), link);
  if (accepted && link.kind !== "invalid") {
    dest.pathname = destinationAfterVerify(link);
  } else {
    dest.pathname = "/login";
    dest.searchParams.set("link", "expired");
  }
  return NextResponse.redirect(dest);
}
