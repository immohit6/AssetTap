import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { ENQUIRY_MAX_BODY_BYTES, allowedOrigins, judgeEnquiry, originAllowed } from "@/lib/enquiry";
import { logServerError } from "@/lib/log";
import { requestIp, withinLimits } from "@/lib/throttle";
import { adminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Enquiries from the public marketing website (demo requests, questions, multi-site quotes).
 *
 * Security stance (the website is a public, untrusted caller):
 *  - Only the exact origins in ENQUIRY_ALLOWED_ORIGINS may post. If that setting is empty the endpoint is closed (503), never open.
 *  - No cookies, no CORS headers: the site reaches this route through its own same-origin proxy, so browsers on other sites cannot read or post to it.
 *  - JSON only, 8 KB at most, strict schema (unknown fields are refused), every value re-checked by the database.
 *  - Rate limited per address, per e-mail and globally. If the counter is down the request is refused (fail closed): a flood matters more than one lost enquiry.
 *  - Bots (honeypot, instant submit, link spam) get the same answer as a person but nothing is stored.
 *  - Answers never echo input, never reveal whether an e-mail was seen before, and carry no stack traces. Nothing personal is logged.
 */
const json = (body: Record<string, unknown>, status: number, extra: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra } });

export async function POST(request: Request) {
  const allowed = allowedOrigins(process.env.ENQUIRY_ALLOWED_ORIGINS);
  if (allowed.length === 0) return json({ ok: false, error: "enquiries_unavailable" }, 503);
  if (!originAllowed(request.headers.get("origin"), allowed)) return json({ ok: false, error: "forbidden" }, 403);
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ ok: false, error: "bad_request" }, 415);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > ENQUIRY_MAX_BODY_BYTES) return json({ ok: false, error: "too_large" }, 413);
  let text: string;
  try { text = await request.text(); } catch { return json({ ok: false, error: "bad_request" }, 400); }
  if (Buffer.byteLength(text, "utf8") > ENQUIRY_MAX_BODY_BYTES) return json({ ok: false, error: "too_large" }, 413);
  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ ok: false, error: "bad_request" }, 400); }

  const verdict = judgeEnquiry(body);
  if (verdict.kind === "invalid") return json({ ok: false, error: "invalid" }, 400);

  const ip = await requestIp();
  const emailHash = verdict.kind === "store" ? createHash("sha256").update(verdict.enquiry.email).digest("hex") : "";
  const ok = await withinLimits([
    { kind: "enquiry-ip", value: ip, windowSeconds: 3600, max: 5 },
    { kind: "enquiry-all", value: "all", windowSeconds: 3600, max: 200 },
    ...(emailHash ? [{ kind: "enquiry-email", value: emailHash, windowSeconds: 86400, max: 3 }] : []),
  ], { failClosed: true });
  if (!ok) return json({ ok: false, error: "rate_limited" }, 429, { "Retry-After": "3600" });

  if (verdict.kind === "drop") return json({ ok: true }, 200);   // looks like a success to a bot; nothing is stored

  const e = verdict.enquiry;
  const { error } = await adminClient().rpc("record_website_enquiry", {
    p_type: e.type, p_name: e.name, p_email: e.email, p_org: e.organisation, p_message: e.message,
    p_plan: e.plan ?? null, p_equipment: e.equipment ?? null, p_facilities: e.facilities ?? null, p_source: e.source ?? null,
  });
  if (error) {
    logServerError("enquiry_store_failed", error);
    return json({ ok: false, error: error.code === "53400" ? "busy" : "unavailable" }, error.code === "53400" ? 429 : 503);
  }
  return json({ ok: true }, 200);
}

/** Every other method is refused. (No GET: nothing is ever read back from here.) */
const refuse = () => json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });
export const GET = refuse, PUT = refuse, PATCH = refuse, DELETE = refuse;
