"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminClient } from "@/lib/supabase/admin";
import { completePinSetup, performAssetAction, type StaffActionResult } from "@/lib/staff-api";
import { newToken, sha256Hex } from "@/lib/tokens";
import { employeeRefSchema, exactlyOneWho, idempotencyKeySchema, pinSchema, setupCodeSchema, shiftChoiceSchema, uuidSchema, whoFields } from "@/lib/validators";

const KIOSK_COOKIE = "kiosk_device";

export interface KioskDevice {
  ok: boolean; message?: string; kiosk_id?: string; kiosk_name?: string;
  facility_id?: string; org_id?: string; facility_name?: string; timezone?: string; badge_signin?: boolean;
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

const lookupSchema = z.object({ ...whoFields, pin: pinSchema }).refine(exactlyOneWho);

/** `who` is `{ employeeRef }` or, where the facility has switched badge sign-in on, `{ badge }`. The PIN is needed either way. */
export async function kioskLookup(who: unknown, pin: unknown): Promise<StaffActionResult> {
  const p = lookupSchema.safeParse({ ...(who as object), pin });
  if (!p.success) return BAD;
  const kiosk = await currentKiosk();
  if (!kiosk.ok || !kiosk.kiosk_id || !kiosk.org_id || !kiosk.facility_id) return { ok: false, code: "kiosk_invalid", message: kiosk.message };
  return performAssetAction({
    action: "lookup", employeeRef: p.data.employeeRef, badge: p.data.badge, facilityId: kiosk.facility_id,
    pin: p.data.pin, orgId: kiosk.org_id, kioskId: kiosk.kiosk_id, idempotencyKey: "lookup-no-key",
  });
}

const actSchema = z.object({
  ...whoFields, pin: pinSchema, assetId: uuidSchema, idempotencyKey: idempotencyKeySchema,
  action: z.enum(["collect", "return", "offer_transfer", "accept_transfer", "decline_transfer", "cancel_transfer"]),
  toRef: employeeRefSchema.optional(),
  shiftChoice: shiftChoiceSchema,
}).refine(exactlyOneWho);

export async function kioskAct(raw: unknown): Promise<StaffActionResult> {
  const p = actSchema.safeParse(raw);
  if (!p.success) return BAD;
  const kiosk = await currentKiosk();
  if (!kiosk.ok || !kiosk.kiosk_id || !kiosk.org_id || !kiosk.facility_id) return { ok: false, code: "kiosk_invalid", message: kiosk.message };
  return performAssetAction({
    action: p.data.action, employeeRef: p.data.employeeRef, badge: p.data.badge, facilityId: kiosk.facility_id,
    pin: p.data.pin, orgId: kiosk.org_id, kioskId: kiosk.kiosk_id,
    assetId: p.data.assetId, idempotencyKey: p.data.idempotencyKey, toRef: p.data.toRef,
    shiftChoice: p.data.action === "collect" ? p.data.shiftChoice : undefined,
  });
}

const handoverSchema = z.object({
  ...whoFields, pin: pinSchema, side: z.enum(["outgoing", "incoming"]),
  note: z.string().max(500).optional(),
}).refine(exactlyOneWho);

/** One side of the shift handover, confirmed on the shared tablet with the person's ID (or badge) and PIN. */
export async function kioskHandover(raw: unknown): Promise<StaffActionResult> {
  const p = handoverSchema.safeParse(raw);
  if (!p.success) return BAD;
  const kiosk = await currentKiosk();
  if (!kiosk.ok || !kiosk.kiosk_id || !kiosk.org_id || !kiosk.facility_id) return { ok: false, code: "kiosk_invalid", message: kiosk.message };
  return performAssetAction({
    action: "handover_confirm", employeeRef: p.data.employeeRef, badge: p.data.badge, facilityId: kiosk.facility_id,
    pin: p.data.pin, orgId: kiosk.org_id, kioskId: kiosk.kiosk_id, idempotencyKey: "handover-no-key",
    note: p.data.note?.trim() || undefined, shiftChoice: p.data.side,
  });
}

const dockSchema = z.object({
  ...whoFields, pin: pinSchema, idempotencyKey: idempotencyKeySchema,
  action: z.enum(["reserve_phone", "cancel_reservation", "smart_exit"]),
}).refine(exactlyOneWho);

/**
 * Equipment-allocation actions: ask for a phone, cancel the request, or the end-of-shift check. Tablet only: the database refuses
 * them without an enrolled tablet in the person's own facility, and a reservation is never custody.
 */
export async function kioskDock(raw: unknown): Promise<StaffActionResult> {
  const p = dockSchema.safeParse(raw);
  if (!p.success) return BAD;
  const kiosk = await currentKiosk();
  if (!kiosk.ok || !kiosk.kiosk_id || !kiosk.org_id || !kiosk.facility_id) return { ok: false, code: "kiosk_invalid", message: kiosk.message };
  return performAssetAction({
    action: p.data.action, employeeRef: p.data.employeeRef, badge: p.data.badge, facilityId: kiosk.facility_id,
    pin: p.data.pin, orgId: kiosk.org_id, kioskId: kiosk.kiosk_id, idempotencyKey: p.data.idempotencyKey,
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
