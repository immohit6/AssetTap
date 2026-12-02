"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminClient } from "@/lib/supabase/admin";
import { completePinSetup, performAssetAction, type StaffActionResult } from "@/lib/staff-api";
import { newToken, sha256Hex } from "@/lib/tokens";
import { employeeRefSchema, idempotencyKeySchema, pinSchema, setupCodeSchema, uuidSchema } from "@/lib/validators";

const KIOSK_COOKIE = "kiosk_device";

export interface KioskDevice {
  ok: boolean; message?: string; kiosk_id?: string; kiosk_name?: string;
  facility_id?: string; org_id?: string; facility_name?: string; timezone?: string;
}

/** Resolves the httpOnly device cookie to an active kiosk. Checked on every call, so revocation is immediate. */
export async function currentKiosk(): Promise<KioskDevice> {
  const token = (await cookies()).get(KIOSK_COOKIE)?.value;
  if (!token || token.length < 32 || token.length > 128) {
    return { ok: false, message: "This tablet is not set up. Ask a manager for an enrolment link." };
  }
  const { data, error } = await adminClient().rpc("kiosk_by_device", { p_device_hash: sha256Hex(token) });
  if (error || !data) return { ok: false, message: "Something went wrong. Please try again." };
  return data as KioskDevice;
}

const BAD: StaffActionResult = { ok: false, code: "bad_request", message: "Please try again." };

const lookupSchema = z.object({ employeeRef: employeeRefSchema, pin: pinSchema });

export async function kioskLookup(employeeRef: unknown, pin: unknown): Promise<StaffActionResult> {
  const p = lookupSchema.safeParse({ employeeRef, pin });
  if (!p.success) return BAD;
  const kiosk = await currentKiosk();
  if (!kiosk.ok || !kiosk.kiosk_id || !kiosk.org_id) return { ok: false, code: "kiosk_invalid", message: kiosk.message };
  return performAssetAction({ action: "lookup", employeeRef: p.data.employeeRef, pin: p.data.pin, orgId: kiosk.org_id, kioskId: kiosk.kiosk_id, idempotencyKey: "lookup-no-key" });
}

const actSchema = z.object({
  employeeRef: employeeRefSchema, pin: pinSchema, assetId: uuidSchema, idempotencyKey: idempotencyKeySchema,
  action: z.enum(["collect", "return", "offer_transfer", "accept_transfer", "decline_transfer", "cancel_transfer"]),
  toRef: employeeRefSchema.optional(),
});

export async function kioskAct(raw: unknown): Promise<StaffActionResult> {
  const p = actSchema.safeParse(raw);
  if (!p.success) return BAD;
  const kiosk = await currentKiosk();
  if (!kiosk.ok || !kiosk.kiosk_id || !kiosk.org_id) return { ok: false, code: "kiosk_invalid", message: kiosk.message };
  return performAssetAction({
    action: p.data.action, employeeRef: p.data.employeeRef, pin: p.data.pin, orgId: kiosk.org_id, kioskId: kiosk.kiosk_id,
    assetId: p.data.assetId, idempotencyKey: p.data.idempotencyKey, toRef: p.data.toRef,
  });
}

const setupSchema = z.object({ employeeRef: employeeRefSchema, setupCode: setupCodeSchema, pin: pinSchema });

/** First-time PIN setup at a shared tablet. */
export async function kioskSetup(raw: unknown): Promise<StaffActionResult> {
  const p = setupSchema.safeParse(raw);
  if (!p.success) return { ok: false, code: "bad_request", message: "Check your Employee ID, setup code and a 6-digit PIN." };
  const kiosk = await currentKiosk();
  if (!kiosk.ok || !kiosk.facility_id || !kiosk.org_id) return { ok: false, code: "kiosk_invalid", message: kiosk.message };
  return completePinSetup({ facilityId: kiosk.facility_id, orgId: kiosk.org_id, employeeRef: p.data.employeeRef, setupCode: p.data.setupCode, pin: p.data.pin });
}

/** One-time enrolment (POST only, so link scanners/prefetchers cannot burn the token). Sets the httpOnly device cookie. */
export async function enrolKiosk(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const back = `/kiosk/enrol/${encodeURIComponent(token)}?error=1`;
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) redirect(back);

  const deviceToken = newToken();
  const { data, error } = await adminClient().rpc("enrol_kiosk", {
    p_enrol_hash: sha256Hex(token), p_device_hash: sha256Hex(deviceToken),
  });
  if (error || !data?.ok) redirect(back);

  (await cookies()).set(KIOSK_COOKIE, deviceToken, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict",
    path: "/", maxAge: 60 * 60 * 24 * 365,
  });
  redirect("/kiosk");
}
