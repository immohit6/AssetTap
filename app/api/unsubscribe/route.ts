import { NextResponse } from "next/server";
import { verifyUnsubscribeToken } from "@/lib/marketing";
import { adminClient } from "@/lib/supabase/admin";
import { logServerError } from "@/lib/log";
import { requestIp, withinLimits } from "@/lib/throttle";

export const dynamic = "force-dynamic";

/**
 * One-tap unsubscribe (RFC 8058) for mail programs that show an "Unsubscribe" button: they POST here with the link from the email's
 * List-Unsubscribe header. POST only (a GET never changes anything), the signed link is the only credential, it can only turn
 * promotional email OFF, and answers reveal nothing about whether the person exists.
 */
const reply = (status: number, extra: Record<string, string> = {}) =>
  new NextResponse(null, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra } });

export async function POST(request: Request) {
  const userId = verifyUnsubscribeToken(new URL(request.url).searchParams.get("t"));
  if (!userId) return reply(400);
  if (!(await withinLimits([{ kind: "unsubscribe-ip", value: await requestIp(), windowSeconds: 3600, max: 30 }], { failClosed: true }))) return reply(429, { "Retry-After": "3600" });
  const { error } = await adminClient().rpc("marketing_unsubscribe", { p_user: userId });
  if (error) { logServerError("marketing_unsubscribe_failed", error); return reply(503); }
  return reply(200);
}
