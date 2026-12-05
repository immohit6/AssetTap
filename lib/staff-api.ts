import "server-only";
import { headers } from "next/headers";
import { adminClient } from "@/lib/supabase/admin";
import { serverEnv } from "@/lib/env";
import { hashSetupCode, hashSignIn } from "@/lib/pin";
import { pinProblem } from "@/lib/pin-rules";
import { clientIpFromHeaders } from "@/lib/ip";
import { logServerError } from "@/lib/log";
import { sourceKeyFromIp } from "@/lib/tokens";

export type StaffAction = "lookup" | "collect" | "return" | "report_fault" | "offer_transfer" | "accept_transfer" | "decline_transfer" | "cancel_transfer";

export interface StaffActionResult {
  ok: boolean;
  code?: string;
  message?: string;
  action?: StaffAction;
  at?: string;
  timezone?: string;
  facility_name?: string;
  staff_name?: string;
  state?: "available" | "held_by_you" | "held_by_other" | "faulty" | "retired" | "missing" | "inspection_due" | "transfer_offered_to_you";
  transfer?: { id: string; direction: "incoming" | "outgoing"; other_name: string; expires_at: string } | null;
  incoming?: { transfer_id: string; asset_id: string; name: string; short_code: string; from_name: string; expires_at: string }[];
  outgoing?: { transfer_id: string; asset_id: string; name: string; short_code: string; to_name: string; expires_at: string }[];
  asset?: { id: string; name: string; short_code: string };
  held?: { id: string; name: string; category: string; short_code: string; checked_out_at: string }[];
  available?: { id: string; name: string; category: string; short_code: string }[];
}

const GENERIC: StaffActionResult = { ok: false, code: "server_error", message: "Something went wrong. Please try again." };

export async function requestSourceKey(): Promise<string> {
  const h = await headers();
  return sourceKeyFromIp(clientIpFromHeaders((name) => h.get(name)));
}

/**
 * The only way staff actions reach the database: one SECURITY DEFINER function, service role, server side.
 * The PIN is hashed here with the server-only pepper; the database never sees the PIN itself.
 */
export async function performAssetAction(input: {
  action: StaffAction;
  orgId: string;
  employeeRef: string;
  pin: string;
  idempotencyKey: string;
  qrToken?: string;
  kioskId?: string;
  assetId?: string;
  note?: string;
  toRef?: string;
}): Promise<StaffActionResult> {
  try {
    const { data, error } = await adminClient().rpc("perform_asset_action", {
      p_action: input.action,
      p_employee_ref: input.employeeRef,
      p_pin_hash: hashSignIn(serverEnv().PIN_PEPPER, input.orgId, input.employeeRef, input.pin),
      p_idempotency_key: input.idempotencyKey,
      p_source_key: await requestSourceKey(),
      p_qr_token: input.qrToken ?? null,
      p_kiosk_id: input.kioskId ?? null,
      p_asset_id: input.assetId ?? null,
      p_note: input.note ?? null,
      p_to_ref: input.toRef ?? null,
    });
    if (error || !data) {
      logServerError("perform_asset_action_failed", error);
      return GENERIC;
    }
    return data as StaffActionResult;
  } catch (e) {
    logServerError("perform_asset_action_threw", e);
    return GENERIC;
  }
}

/**
 * First-time PIN setup: the Employee ID plus the one-time code a manager issued, and the PIN the person chose.
 * Obvious PINs are refused here, before anything is sent. Failures are counted and rate limited in the database.
 */
export async function completePinSetup(input: { facilityId: string; orgId: string; employeeRef: string; setupCode: string; pin: string }): Promise<StaffActionResult> {
  const problem = pinProblem(input.pin, input.employeeRef);
  if (problem) return { ok: false, code: "weak_pin", message: problem };
  try {
    const pepper = serverEnv().PIN_PEPPER;
    const { data, error } = await adminClient().rpc("complete_pin_setup", {
      p_facility_id: input.facilityId,
      p_employee_ref: input.employeeRef,
      p_setup_hash: hashSetupCode(pepper, input.orgId, input.employeeRef, input.setupCode),
      p_pin_hash: hashSignIn(pepper, input.orgId, input.employeeRef, input.pin),
      p_source_key: await requestSourceKey(),
    });
    if (error || !data) {
      logServerError("complete_pin_setup_failed", error);
      return GENERIC;
    }
    return data as StaffActionResult;
  } catch (e) {
    logServerError("complete_pin_setup_threw", e);
    return GENERIC;
  }
}
