"use server";
import { z } from "zod";
import { performAssetAction, type StaffActionResult } from "@/lib/staff-api";
import { adminClient } from "@/lib/supabase/admin";
import { credentialSchema, idempotencyKeySchema, noteSchema, qrTokenSchema } from "@/lib/validators";

const inputSchema = z.object({
  token: qrTokenSchema,
  pin: credentialSchema,
  action: z.enum(["lookup", "collect", "return", "report_fault"]),
  idempotencyKey: idempotencyKeySchema.optional(),
  note: noteSchema,
});

const BAD: StaffActionResult = { ok: false, code: "bad_request", message: "Please check the PIN and try again." };

export interface AssetInfo { ok: boolean; message?: string; asset_name?: string; facility_name?: string; facility_id?: string; timezone?: string }

/** Public, pre-PIN info: asset name and facility only. */
export async function getAssetInfo(token: string): Promise<AssetInfo> {
  const parsed = qrTokenSchema.safeParse(token);
  if (!parsed.success) return { ok: false, message: "This label is no longer valid. Ask a manager for a new one." };
  const { data, error } = await adminClient().rpc("public_asset_info", { p_qr_token: parsed.data });
  if (error || !data) return { ok: false, message: "Something went wrong. Please try again." };
  return data as AssetInfo;
}

export async function assetAction(raw: unknown): Promise<StaffActionResult> {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return BAD;
  const { token, pin, action, idempotencyKey, note } = parsed.data;
  if (action !== "lookup" && !idempotencyKey) return BAD;

  const info = await getAssetInfo(token);
  if (!info.ok || !info.facility_id) return { ok: false, code: "label_invalid", message: info.message };

  return performAssetAction({
    action, pin, qrToken: token, facilityIdForHash: info.facility_id,
    idempotencyKey: idempotencyKey ?? "lookup-no-key", note,
  });
}
