import "server-only";
import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";

/** Every billing API error has this shape: { ok: false, error: { code, message } }. Messages are safe to show. */
export type ApiCode =
  | "unauthenticated" | "forbidden" | "bad_origin" | "bad_request" | "invalid_plan" | "checkout_unavailable"
  | "already_subscribed" | "no_payment_account" | "busy" | "provider_error" | "server_error"
  | "code_invalid" | "code_expired" | "code_unavailable" | "code_wrong_plan" | "legal_required" | "plan_unavailable";

const STATUS: Record<ApiCode, number> = {
  unauthenticated: 401, forbidden: 403, bad_origin: 403, bad_request: 400, invalid_plan: 400, checkout_unavailable: 503,
  already_subscribed: 409, no_payment_account: 409, busy: 409, provider_error: 502, server_error: 500,
  code_invalid: 400, code_expired: 400, code_unavailable: 400, code_wrong_plan: 400, legal_required: 409, plan_unavailable: 409,
};
const MESSAGE: Record<ApiCode, string> = {
  unauthenticated: "Log in to continue.",
  forbidden: "Only the organisation's billing owner can do this.",
  bad_origin: "This request was not sent from AssetTap.",
  bad_request: "That request was not understood.",
  invalid_plan: "Choose a valid plan and billing interval.",
  checkout_unavailable: "Online purchase is not switched on yet. Please contact AssetTap to arrange your plan.",
  already_subscribed: "This organisation already has a subscription. Use the billing portal to change it.",
  busy: "Another billing action for this organisation is still in progress. Wait a moment, then check the billing page before trying again.",
  no_payment_account: "There is no payment account to manage yet. Start a subscription first.",
  provider_error: "The payment provider could not be reached. Nothing was charged. Please try again.",
  server_error: "Something went wrong. Please try again.",
  code_invalid: "That promotion code is not valid. Check it and try again, or leave it blank.",
  code_expired: "That promotion code has expired.",
  code_unavailable: "That promotion code has already been used or has no uses left.",
  code_wrong_plan: "That promotion code does not apply to the plan you chose.",
  legal_required: "Please accept the Terms of Service and Privacy Policy to continue.",
  plan_unavailable: "That plan is not available at the moment. Please choose another plan.",
};
export const isApiCode = (v: unknown): v is ApiCode => typeof v === "string" && Object.prototype.hasOwnProperty.call(MESSAGE, v);

export const apiError = (code: ApiCode) =>
  NextResponse.json({ ok: false, error: { code, message: MESSAGE[code] } }, { status: STATUS[code], headers: { "Cache-Control": "no-store" } });
export const apiOk = (body: Record<string, unknown>, cache = "no-store") =>
  NextResponse.json({ ok: true, ...body }, { headers: { "Cache-Control": cache } });
export const errorMessage = (code: ApiCode) => MESSAGE[code];

/** Browser POSTs carry an Origin header; anything not from our own site is refused (cookie sessions must not be usable cross-site). */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(serverEnv().APP_URL).origin; } catch { return false; }
}
