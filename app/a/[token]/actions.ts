"use server";
import { z } from "zod";
import { completePinSetup, performAssetAction, type StaffActionResult } from "@/lib/staff-api";
import { adminClient } from "@/lib/supabase/admin";
import { noteWithCategory } from "@/lib/fault-categories";
import { FAULT_SEVERITY_KEYS } from "@/lib/fault-note";
import { employeeRefSchema, exactlyOneWho, idempotencyKeySchema, noteSchema, pinSchema, qrTokenSchema, setupCodeSchema, shiftChoiceSchema, whoFields } from "@/lib/validators";
import { passkeyPerformAction, passkeySessionSchema } from "@/lib/staff-passkeys";
import { passkeyDeps } from "@/lib/staff-passkeys-server";
import { requestSourceKey } from "@/lib/staff-api";

const inputSchema = z.object({
  token: qrTokenSchema,
  ...whoFields,
  pin: pinSchema.optional(),
  /** A passkey sign-in on this label, instead of Employee ID (or badge) and PIN. Never combined with them. */
  passkeySession: passkeySessionSchema.optional(),
  action: z.enum(["lookup", "collect", "return", "report_fault", "offer_transfer", "accept_transfer", "decline_transfer", "cancel_transfer"]),
  toRef: employeeRefSchema.optional(),
  idempotencyKey: idempotencyKeySchema.optional(),
  note: noteSchema,
  faultCategory: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/).optional(),
  faultSeverity: z.enum(FAULT_SEVERITY_KEYS).optional(),
  shiftChoice: shiftChoiceSchema,
}).refine((v) => (v.passkeySession !== undefined
  ? v.employeeRef === undefined && v.badge === undefined && v.pin === undefined
  : v.pin !== undefined && exactlyOneWho(v)));

const BAD: StaffActionResult = { ok: false, code: "bad_request", message: "Please check your Employee ID and PIN and try again." };

export interface AssetInfo { ok: boolean; message?: string; asset_name?: string; facility_name?: string; facility_id?: string; org_id?: string; timezone?: string; badge_signin?: boolean }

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
  const { token, employeeRef, badge, pin, passkeySession, action, idempotencyKey, note, toRef, shiftChoice, faultCategory, faultSeverity } = parsed.data;
  if (action === "offer_transfer" && !toRef) return { ok: false, code: "receiver_unknown", message: "Enter your colleague's Employee ID." };
  if (action !== "lookup" && !idempotencyKey) return BAD;

  if (passkeySession) {
    // The database re-checks the session (this label only, not expired, passkey and person still active) and then runs the very same action.
    return passkeyPerformAction(passkeyDeps(), {
      session: passkeySession, qrToken: token, action, idempotencyKey: idempotencyKey ?? "lookup-no-key", source: await requestSourceKey(),
      note: action === "report_fault" ? await noteWithCategory(faultCategory, note, faultSeverity) : note, toRef,
      shiftChoice: action === "collect" ? shiftChoice : undefined,
    });
  }

  const info = await getAssetInfo(token);
  if (!info.ok || !info.org_id || !info.facility_id || pin === undefined) return { ok: false, code: "label_invalid", message: info.message };

  return performAssetAction({
    action, employeeRef, badge, facilityId: info.facility_id, pin, qrToken: token, orgId: info.org_id,
    idempotencyKey: idempotencyKey ?? "lookup-no-key", note: action === "report_fault" ? await noteWithCategory(faultCategory, note, faultSeverity) : note, toRef,
    shiftChoice: action === "collect" ? shiftChoice : undefined,
  });
}

const setupSchema = z.object({ token: qrTokenSchema, employeeRef: employeeRefSchema, setupCode: setupCodeSchema, pin: pinSchema });

/** First-time PIN setup from a label page. The label only tells us which facility we are in. */
export async function setupPinAction(raw: unknown): Promise<StaffActionResult> {
  const parsed = setupSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "bad_request", message: "Check your Employee ID, setup code and a 6-digit PIN." };
  const info = await getAssetInfo(parsed.data.token);
  if (!info.ok || !info.facility_id || !info.org_id) return { ok: false, code: "label_invalid", message: info.message };
  return completePinSetup({ facilityId: info.facility_id, orgId: info.org_id, employeeRef: parsed.data.employeeRef, setupCode: parsed.data.setupCode, pin: parsed.data.pin });
}
