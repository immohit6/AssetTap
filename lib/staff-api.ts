import "server-only";
import { headers } from "next/headers";
import { adminClient } from "@/lib/supabase/admin";
import { serverEnv } from "@/lib/env";
import { hashCredential } from "@/lib/pin";
import { clientIpFromHeaders } from "@/lib/ip";
import { logServerError } from "@/lib/log";
import { sourceKeyFromIp } from "@/lib/tokens";

export interface StaffActionResult {
  ok: boolean;
  code?: string;
  message?: string;
  action?: "lookup" | "collect" | "return" | "report_fault";
  at?: string;
  timezone?: string;
  facility_name?: string;
  staff_name?: string;
  state?: "available" | "held_by_you" | "held_by_other" | "faulty" | "retired";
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
  action: "lookup" | "collect" | "return" | "report_fault";
  facilityIdForHash: string;
  pin: string;
  idempotencyKey: string;
  qrToken?: string;
  kioskId?: string;
  assetId?: string;
  note?: string;
}): Promise<StaffActionResult> {
  try {
    const { data, error } = await adminClient().rpc("perform_asset_action", {
      p_action: input.action,
      p_pin_hash: hashCredential(serverEnv().PIN_PEPPER, input.facilityIdForHash, input.pin),
      p_idempotency_key: input.idempotencyKey,
      p_source_key: await requestSourceKey(),
      p_qr_token: input.qrToken ?? null,
      p_kiosk_id: input.kioskId ?? null,
      p_asset_id: input.assetId ?? null,
      p_note: input.note ?? null,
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
