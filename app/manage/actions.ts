"use server";
import QRCode from "qrcode";
import { PERSONAL_ALERT_KINDS } from "@/lib/notification-kinds";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { friendlyDbError, getManagerContext } from "@/lib/auth";
import { syncFacilityQuantity } from "@/lib/billing/facility-quantity";
import { errorCodeFromDb, type ErrorCode, type OkCode } from "@/lib/flash";
import type { FormState } from "@/lib/form-state";
import { badgeHashFor, createStaffWithSetupCode, issueSetupCodeFor } from "@/lib/staff-service";
import { normaliseEmployeeRef } from "@/lib/pin-format";
import { newToken, sha256Hex } from "@/lib/tokens";
import { assetSchema, badgeSchema, kioskSchema, staffSchema, uuidSchema } from "@/lib/validators";
import { serverEnv } from "@/lib/env";
import { parseChecklistText } from "@/lib/maintenance";
import { ACTIVE_FACILITY_COOKIE } from "@/lib/facility-select";
import { safeManageReturn, withQueryParam } from "@/lib/safe-return";

const safeReturn = safeManageReturn;
function backOk(path: string, code: OkCode): never { redirect(withQueryParam(path, "ok", code)); }
function backError(path: string, code: ErrorCode): never { redirect(withQueryParam(path, "error", code)); }

// ------------------------------------------------------------------ assets

export async function createAssetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = assetSchema.safeParse({ name: formData.get("name"), category: formData.get("category") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("create_asset", { p_facility_id: facility.id, p_name: parsed.data.name, p_category: parsed.data.category });
  if (error) return { error: friendlyDbError(error.message) };
  revalidatePath("/manage", "layout");
  return { ok: true, message: `Added "${parsed.data.name}". Tick it in the list below and press "Print labels" to get its QR label.` };
}

export async function updateAssetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuidSchema.safeParse(formData.get("assetId"));
  const parsed = assetSchema.safeParse({ name: formData.get("name"), category: formData.get("category") ?? "" });
  if (!id.success || !parsed.success) return { error: parsed.success ? "Unknown item." : (parsed.error.issues[0]?.message ?? "Check the form.") };
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("update_asset", { p_asset_id: id.data, p_name: parsed.data.name, p_category: parsed.data.category });
  if (error) return { error: friendlyDbError(error.message) };
  revalidatePath("/manage", "layout");
  return { ok: true, message: "Saved." };
}

const assetActionSchema = z.object({
  assetId: uuidSchema, action: z.enum(["resolve_fault", "retire", "rotate_qr", "force_return"]),
  note: z.string().trim().max(200).optional(),
});

/** Button actions on an asset: resolve fault, retire, new QR label, force return. */
export async function manageAssetAction(formData: FormData) {
  const back = safeReturn(formData.get("returnTo"), "/manage");
  const parsed = assetActionSchema.safeParse({ assetId: formData.get("assetId"), action: formData.get("action"), note: formData.get("note") || undefined });
  if (!parsed.success) backError(back, "unknown_item");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("manager_asset_action", { p_asset_id: parsed.data!.assetId, p_action: parsed.data!.action, p_note: parsed.data!.note ?? null });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  const done = { resolve_fault: "fault_resolved", retire: "item_retired", rotate_qr: "qr_rotated", force_return: "item_returned" } as const;
  backOk(back, done[parsed.data!.action]);
}

// ------------------------------------------------------------------- staff

export async function createStaffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = staffSchema.safeParse({ displayName: formData.get("displayName"), employeeRef: formData.get("employeeRef") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter a name and an Employee ID." };
  const { supabase, facility, orgId, can } = await getManagerContext();
  // Optional designation. Only managers allowed to allocate equipment may set one; the database re-checks this.
  const rawRole = String(formData.get("roleId") ?? "");
  const role = rawRole ? uuidSchema.safeParse(rawRole) : null;
  if (rawRole && !role?.success) return { error: "Choose a designation from the list." };
  if (role?.success && !can("manage_allocation")) return { error: "You don't have access to set a designation." };
  const r = await createStaffWithSetupCode(supabase, orgId, facility.id, parsed.data.displayName, parsed.data.employeeRef);
  if (!r.ok) return { error: /duplicate key|unique/i.test(r.error) ? "That Employee ID is already used in your organisation." : friendlyDbError(r.error) };
  let roleNote = "";
  if (role?.success && r.staffId) {
    const { data, error } = await supabase.rpc("dock_staff_designation_set", { p_staff: r.staffId, p_role: role.data, p_reason: "Set when the staff member was added" });
    const failed = error || (data as { ok?: boolean } | null)?.ok === false;
    roleNote = failed ? " Their designation could not be saved: set it under Equipment, Dock hardware and who is what." : " Designation saved.";
  }
  revalidatePath("/manage/staff");
  return { ok: true, message: `${parsed.data.displayName} added.${roleNote} Give them this code so they can choose their own PIN.`, secret: { label: `Setup code for ${parsed.data.displayName} (valid 7 days)`, value: r.code } };
}

/** Sets or changes a person's professional designation from the Staff list. The database re-checks permission, the role, and that the person is active. */
export async function setStaffDesignationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const staff = uuidSchema.safeParse(formData.get("staffId"));
  const role = uuidSchema.safeParse(formData.get("roleId"));
  if (!staff.success || !role.success) return { error: "Choose a designation from the list." };
  const { supabase, can } = await getManagerContext();
  if (!can("manage_allocation")) return { error: "You don't have access to set a designation." };
  const { data, error } = await supabase.rpc("dock_staff_designation_set", { p_staff: staff.data, p_role: role.data, p_reason: "Set from the Staff list" });
  if (error) return { error: friendlyDbError(error.message) };
  if ((data as { ok?: boolean; message?: string } | null)?.ok === false) return { error: "That could not be saved. Please try again." };
  revalidatePath("/manage/staff");
  const changed = (data as { changed?: boolean } | null)?.changed;
  return { ok: true, message: changed === false ? "They already have that designation." : "Designation saved." };
}

/** Ends the person's current PIN (if any) and creates a new one-time setup code. Also how a missing Employee ID is added. */
export async function issueSetupCodeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  if (!id.success) return { error: "Unknown person." };
  const name = String(formData.get("displayName") ?? "").slice(0, 80);
  const rawRef = String(formData.get("employeeRef") ?? "").trim();
  if (rawRef && !normaliseEmployeeRef(rawRef)) return { error: "Employee IDs use letters, numbers and . _ / # - (no spaces)." };
  const { supabase, orgId } = await getManagerContext();
  const r = await issueSetupCodeFor(supabase, orgId, id.data, rawRef || undefined);
  if (!r.ok) return { error: /duplicate key|unique/i.test(r.error) ? "That Employee ID is already used in your organisation." : friendlyDbError(r.error) };
  revalidatePath("/manage/staff");
  return { ok: true, secret: { label: `Setup code${name ? ` for ${name}` : ""} (valid 7 days). Their old PIN no longer works`, value: r.code } };
}

/** Erasure or correction request: removes a deactivated person's name and Employee ID while keeping the equipment history intact. */
export async function anonymiseStaffAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  if (!id.success) backError("/manage/staff", "unknown_person");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("anonymise_staff", { p_staff_id: id.data! });
  if (error) backError("/manage/staff", /Deactivate this person/.test(error.message) ? "deactivate_first" : errorCodeFromDb(error.message));
  revalidatePath("/manage/staff");
  backOk("/manage/staff", "staff_anonymised");
}

export async function unlockStaffAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  if (!id.success) backError("/manage/staff", "unknown_person");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("unlock_staff", { p_staff_id: id.data! });
  if (error) backError("/manage/staff", errorCodeFromDb(error.message));
  revalidatePath("/manage/staff");
  backOk("/manage/staff", "pin_unlocked");
}

/** Registers (or replaces) a person's badge. The number is hashed here with the server-only pepper; only the hash is stored. */
export async function registerBadgeAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  if (!id.success) backError("/manage/staff", "unknown_person");
  const badge = badgeSchema.safeParse(String(formData.get("badge") ?? ""));
  if (!badge.success) backError("/manage/staff", "badge_invalid");
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("register_staff_badge", { p_staff_id: id.data!, p_badge_hash: badgeHashFor(facility.org_id, badge.data!) });
  if (error) backError("/manage/staff", errorCodeFromDb(error.message));
  revalidatePath("/manage/staff");
  backOk("/manage/staff", "badge_saved");
}

export async function removeBadgeAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  if (!id.success) backError("/manage/staff", "unknown_person");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("remove_staff_badge", { p_staff_id: id.data! });
  if (error) backError("/manage/staff", errorCodeFromDb(error.message));
  revalidatePath("/manage/staff");
  backOk("/manage/staff", "badge_removed");
}

/** The owner's (or an administrator's) switch for tap-your-badge sign-in at this facility. */
export async function setBadgeSigninAction(formData: FormData) {
  const on = formData.get("enabled") === "on";
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("set_badge_signin", { p_facility_id: facility.id, p_enabled: on });
  if (error) backError("/manage/settings", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/settings", on ? "badge_signin_on" : "badge_signin_off");
}

export async function setStaffActiveAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  const active = formData.get("active") === "true";
  if (!id.success) backError("/manage/staff", "unknown_person");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("set_staff_active", { p_staff_id: id.data!, p_active: active });
  if (error) backError("/manage/staff", errorCodeFromDb(error.message));
  revalidatePath("/manage/staff");
  backOk("/manage/staff", active ? "staff_reactivated" : "staff_deactivated");
}

/**
 * Lost phone or someone who has left: switches off a person's passkeys, one (passkeyId) or all of them. A passkey belongs to the person, so this
 * applies at every facility they work at. Their Employee ID and PIN still work. Audited.
 */
export async function revokeStaffPasskeysAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  const rawPasskey = formData.get("passkeyId");
  const passkey = rawPasskey === null || rawPasskey === "" ? null : uuidSchema.safeParse(rawPasskey);
  if (!id.success || (passkey !== null && !passkey.success)) backError("/manage/staff", "unknown_person");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("revoke_staff_passkeys", { p_staff_id: id.data!, p_passkey_id: passkey === null ? null : passkey.data! });
  if (error) backError("/manage/staff", errorCodeFromDb(error.message));
  revalidatePath("/manage/staff");
  backOk("/manage/staff", "staff_passkeys_revoked");
}

// ----------------------------------------------------------------- kiosks

function enrolLink(token: string) {
  return `${serverEnv().APP_URL}/kiosk/enrol/${token}`;
}

/** The one-time enrolment link plus a QR code of it, so the tablet can simply scan it with its camera. */
async function enrolSecret(label: string, token: string): Promise<NonNullable<FormState["secret"]>> {
  const value = enrolLink(token);
  const qrSvg = await QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { label, value, qrSvg };
}

export async function createKioskAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = kioskSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter a name." };
  const { supabase, facility } = await getManagerContext();
  const token = newToken();
  const { error } = await supabase.rpc("create_kiosk", { p_facility_id: facility.id, p_name: parsed.data.name, p_enrol_hash: sha256Hex(token) });
  if (error) return { error: friendlyDbError(error.message) };
  revalidatePath("/manage/kiosks");
  return { ok: true, secret: await enrolSecret("One-time enrolment link and QR code (valid 24 hours, works once)", token) };
}

export async function reissueKioskAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuidSchema.safeParse(formData.get("kioskId"));
  if (!id.success) return { error: "Unknown tablet." };
  const { supabase } = await getManagerContext();
  const token = newToken();
  const { error } = await supabase.rpc("reissue_kiosk_enrolment", { p_kiosk_id: id.data, p_enrol_hash: sha256Hex(token) });
  if (error) return { error: friendlyDbError(error.message) };
  revalidatePath("/manage/kiosks");
  return { ok: true, secret: await enrolSecret("New one-time enrolment link and QR code (valid 24 hours, works once). The old link no longer works, and the tablet stops working until this one is used", token) };
}

export async function revokeKioskAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("kioskId"));
  if (!id.success) backError("/manage/kiosks", "unknown_tablet");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("revoke_kiosk", { p_kiosk_id: id.data! });
  if (error) backError("/manage/kiosks", errorCodeFromDb(error.message));
  revalidatePath("/manage/kiosks");
  backOk("/manage/kiosks", "kiosk_revoked");
}

// -------------------------------------------------------------- PIN lockout

export async function clearPinLockoutAction() {
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("clear_pin_lockout", { p_facility_id: facility.id });
  if (error) backError("/manage/staff", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/staff", "pin_unlocked");
}

// ------------------------------------------------------- missing equipment

export async function markMissingAction(formData: FormData) {
  const asset = uuidSchema.safeParse(formData.get("assetId"));
  const back = safeReturn(formData.get("returnTo"), "/manage");
  if (!asset.success) backError(back, "unknown_item");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("mark_asset_missing", { p_asset_id: asset.data!, p_note: String(formData.get("note") ?? "").slice(0, 200) || null });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk(back, "item_missing");
}

export async function recoverAssetAction(formData: FormData) {
  const asset = uuidSchema.safeParse(formData.get("assetId"));
  const back = safeReturn(formData.get("returnTo"), "/manage");
  if (!asset.success) backError(back, "unknown_item");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("recover_asset", { p_asset_id: asset.data!, p_condition: String(formData.get("condition") ?? ""), p_note: String(formData.get("note") ?? "").slice(0, 200) || null });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk(back, "item_recovered");
}

/** A manager gives the holder more time: the new due time is the current one (or now, if already late) plus N hours. Audited. */
export async function extendDueAction(formData: FormData) {
  const asset = uuidSchema.safeParse(formData.get("assetId"));
  const back = safeReturn(formData.get("returnTo"), "/manage");
  if (!asset.success) backError(back, "unknown_item");
  const hours = Number(formData.get("hours"));
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200);
  if (![1, 2, 4, 8, 12, 24].includes(hours) || reason.length < 3) backError(back, "extend_invalid");
  const { supabase } = await getManagerContext();
  const { data: row } = await supabase.from("asset_board").select("due_at").eq("id", asset.data!).maybeSingle();
  const from = Math.max(Date.now(), row?.due_at ? Date.parse(String(row.due_at)) : 0);
  const { error } = await supabase.rpc("extend_due", { p_asset: asset.data!, p_until: new Date(from + hours * 3600_000).toISOString(), p_reason: reason });
  if (error) backError(back, "extend_invalid");
  revalidatePath("/manage", "layout");
  backOk(back, "due_extended");
}

// ----------------------------------------------------------- shift handover

/** One side of the current shift handover, confirmed by the signed-in person (anyone who can view the facility). */
export async function confirmHandoverAction(formData: FormData) {
  const back = "/manage/handover";
  const side = String(formData.get("side") ?? "");
  const shift = String(formData.get("shift") ?? "").slice(0, 40);
  const ret = shift ? `${back}?shift=${encodeURIComponent(shift)}&` : `${back}?`;
  if (side !== "outgoing" && side !== "incoming") redirect(`${ret}error=handover_invalid`);
  const note = String(formData.get("note") ?? "").trim().slice(0, 500) || null;
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("handover_confirm", { p_facility: facility.id, p_side: side, p_note: note });
  if (error) {
    const code: ErrorCode = /already been confirmed/i.test(error.message) ? "handover_done" : /no shift handover/i.test(error.message) ? "handover_none" : errorCodeFromDb(error.message);
    redirect(`${ret}error=${code}`);
  }
  revalidatePath(back);
  redirect(`${ret}ok=handover_confirmed`);
}

export async function handoverSettingsAction(formData: FormData) {
  const back = "/manage/handover";
  const reminder = Number(formData.get("reminder"));
  const escalate = Number(formData.get("escalate"));
  if (!Number.isInteger(reminder) || reminder < 0 || reminder > 240 || !Number.isInteger(escalate) || escalate < 5 || escalate > 480) backError(back, "handover_settings_invalid");
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("set_handover_settings", { p_facility: facility.id, p_reminder_minutes: reminder, p_escalate_minutes: escalate });
  if (error) backError(back, /must be between/i.test(error.message) ? "handover_settings_invalid" : errorCodeFromDb(error.message));
  revalidatePath(back);
  backOk(back, "handover_settings_saved");
}

// ----------------------------------------------------------- hand-overs

/** A manager moves an item to someone directly (for example when the holder has gone home). Audited. */
export async function managerTransferAction(formData: FormData) {
  const asset = uuidSchema.safeParse(formData.get("assetId"));
  const to = uuidSchema.safeParse(formData.get("staffId"));
  const back = safeReturn(formData.get("returnTo"), "/manage");
  if (!asset.success || !to.success) backError(back, "unknown_person");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("manager_transfer", { p_asset_id: asset.data!, p_to_staff_id: to.data!, p_note: String(formData.get("note") ?? "").slice(0, 200) || null });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk(back, "item_moved");
}

// --------------------------------------------------- automatic missing-equipment

export async function saveAutoMissingAction(formData: FormData) {
  const raw = String(formData.get("days") ?? "").trim();
  const days = raw === "" ? null : z.coerce.number().int().min(1).max(90).safeParse(raw);
  if (days !== null && !days.success) backError("/manage/settings", "auto_missing_invalid");
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("set_auto_missing", { p_facility_id: facility.id, p_days: days === null ? null : days.data });
  if (error) backError("/manage/settings", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/settings", "auto_missing_saved");
}

// --------------------------------------------------------------- alerts

export async function saveAlertSettingsAction(formData: FormData) {
  const minutes = z.coerce.number().int().min(5).max(10080).safeParse(formData.get("escalate"));
  if (!minutes.success) backError("/manage/settings", "rules_invalid");
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("set_alert_settings", { p_facility_id: facility.id, p_enabled: formData.get("enabled") === "on", p_escalate_minutes: minutes.data! });
  if (error) backError("/manage/settings", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/settings", "alerts_saved");
}

export async function saveNotificationPrefsAction(formData: FormData) {
  const { supabase } = await getManagerContext();
  for (const { kind } of PERSONAL_ALERT_KINDS) {
    const { error } = await supabase.rpc("set_notification_pref", { p_kind: kind, p_enabled: formData.get(kind) === "on" });
    if (error) backError("/manage/settings", errorCodeFromDb(error.message));
  }
  backOk("/manage/settings", "prefs_saved");
}

const routeUsers = z.array(z.string().uuid()).max(25);

/**
 * Who gets which kind of alert at this facility. Each kind lists the managers ticked for it; none ticked means everyone who manages the
 * facility, as before. The database checks the role, that the facility is the manager's own, and that everyone chosen manages it too.
 */
export async function saveAlertRoutesAction(formData: FormData) {
  const { supabase, facility } = await getManagerContext();
  const chosen = PERSONAL_ALERT_KINDS.map(({ kind }) => ({ kind, users: routeUsers.safeParse(formData.getAll(`route_${kind}`)) }));
  if (chosen.some((c) => !c.users.success)) backError("/manage/settings", "route_invalid");
  for (const c of chosen) {
    const { error } = await supabase.rpc("set_alert_route", { p_facility_id: facility.id, p_kind: c.kind, p_users: c.users.data });
    if (error) backError("/manage/settings", errorCodeFromDb(error.message));
  }
  backOk("/manage/settings", "routes_saved");
}

/** Opt in or out of Asset Tap's own news and offers. Off unless the person turns it on; each change is recorded with the time. */
export async function saveMarketingChoiceAction(formData: FormData) {
  const { supabase } = await getManagerContext();
  const on = formData.get("news") === "on";
  const { error } = await supabase.rpc("my_marketing_set", { p_subscribed: on });
  if (error) backError("/manage/settings", errorCodeFromDb(error.message));
  backOk("/manage/settings", on ? "marketing_on" : "marketing_off");
}

// ----------------------------------------------------------- shifts and due times

/** Same limit as set_facility_rules in the database. */
const MAX_SHIFT_ROWS = 6;

const rulesSchema = z.object({
  dueRule: z.enum(["hours", "end_of_shift"]),
  // The number of hours is only needed for the fixed-hours rule. With end-of-shift returns it may be left blank (the saved value is kept).
  hours: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.coerce.number().int().min(1).max(720).optional()),
  grace: z.coerce.number().int().min(0).max(1440),
}).refine((v) => v.dueRule === "end_of_shift" || v.hours !== undefined, { path: ["hours"], message: "Enter the number of hours" });

export async function saveRulesAction(formData: FormData) {
  const parsed = rulesSchema.safeParse({ dueRule: formData.get("dueRule"), hours: formData.get("hours"), grace: formData.get("grace") });
  if (!parsed.success) backError("/manage/settings", "rules_invalid");
  // The database allows up to MAX_SHIFT_ROWS shifts. Never drop a row silently: anything filled in beyond that is refused.
  const shifts: { name: string; start: string; end: string }[] = [];
  for (let i = 0; i < MAX_SHIFT_ROWS + 10; i++) {
    const name = String(formData.get(`name${i}`) ?? "").trim();
    const start = String(formData.get(`start${i}`) ?? "").trim();
    const end = String(formData.get(`end${i}`) ?? "").trim();
    if (!name && !start && !end) continue;
    if (i >= MAX_SHIFT_ROWS) redirect(`/manage/settings?error=rules_invalid&detail=${encodeURIComponent("Use at most 6 shifts")}`);
    shifts.push({ name, start, end });
  }
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("set_facility_rules", {
    p_facility_id: facility.id, p_due_rule: parsed.data!.dueRule, p_hours: parsed.data!.hours ?? null, p_grace_minutes: parsed.data!.grace, p_shifts: shifts,
  });
  if (error) {
    const friendly = ruleMessage(error.message);
    if (friendly) redirect(`/manage/settings?error=rules_invalid&detail=${encodeURIComponent(friendly)}`);
    backError("/manage/settings", errorCodeFromDb(error.message));
  }
  revalidatePath("/manage", "layout");
  backOk("/manage/settings", "rules_saved");
}

const policySchema = z.object({
  early: z.coerce.number().int().min(0).max(60),
  outOfShift: z.enum(["block", "fixed_hours"]),
});

/** Early-collection allowance and what happens when nobody's shift is running. Manager-only, audited by the database function. */
export async function saveShiftPolicyAction(formData: FormData) {
  const parsed = policySchema.safeParse({ early: formData.get("early"), outOfShift: formData.get("outOfShift") });
  if (!parsed.success) backError("/manage/settings", "rules_invalid");
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("set_facility_shift_policy", {
    p_facility_id: facility.id, p_early_minutes: parsed.data!.early, p_out_of_shift_policy: parsed.data!.outOfShift,
  });
  if (error) {
    const friendly = ruleMessage(error.message);
    if (friendly) redirect(`/manage/settings?error=rules_invalid&detail=${encodeURIComponent(friendly)}`);
    backError("/manage/settings", errorCodeFromDb(error.message));
  }
  revalidatePath("/manage", "layout");
  backOk("/manage/settings", "rules_saved");
}

/** Only these fixed sentences from our own database function are ever shown back; anything else becomes a generic error. */
function ruleMessage(message: string): string | null {
  const known = [
    "Shifts must not overlap", "At most two shifts can overlap at the same time", "Two shifts can overlap by at most 2 hours (a handover)", "Shift names cannot contain |", "Shift times must look like 07:00", "A shift must start and end at different times", "Shift names must be different",
    "Each shift needs a name of up to 40 characters", "Add at least one shift to use end-of-shift due times", "Hours must be between 1 and 720",
    "Grace must be between 0 and 1440 minutes", "Use at most 6 shifts", "Early collection must be between 0 and 60 minutes", "Unknown out-of-shift rule",
  ];
  return known.find((k) => message.includes(k)) ?? null;
}

// ------------------------------------------------- maintenance and inspections

const planSchema = z.object({
  assetId: uuidSchema,
  title: z.string().trim().min(1).max(80),
  days: z.coerce.number().int().min(1).max(730),
});

export async function createPlanAction(formData: FormData) {
  const parsed = planSchema.safeParse({ assetId: formData.get("assetId"), title: formData.get("title"), days: formData.get("days") });
  const checklist = parseChecklistText(String(formData.get("checklist") ?? ""));
  if (!parsed.success || checklist === null) backError("/manage/maintenance", "plan_invalid");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("create_maintenance_plan", {
    p_asset_id: parsed.data!.assetId, p_title: parsed.data!.title, p_interval_days: parsed.data!.days,
    p_checklist: checklist, p_block_collect: formData.get("block") === "on",
  });
  if (error) backError("/manage/maintenance", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/maintenance", "plan_created");
}

export async function recordInspectionAction(formData: FormData) {
  const plan = uuidSchema.safeParse(formData.get("planId"));
  const result = z.enum(["pass", "fail"]).safeParse(formData.get("result"));
  if (!plan.success || !result.success) backError("/manage/maintenance", "plan_invalid");
  const count = z.coerce.number().int().min(0).max(20).safeParse(formData.get("count"));
  if (!count.success) backError("/manage/maintenance", "plan_invalid");
  const ticks = Array.from({ length: count.data! }, (_, i) => formData.get(`tick${i}`) === "on");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("record_inspection", {
    p_plan_id: plan.data!, p_result: result.data!, p_ticks: ticks, p_note: String(formData.get("note") ?? "").slice(0, 200) || null,
  });
  if (error) backError("/manage/maintenance", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/maintenance", "inspection_recorded");
}

export async function setPlanActiveAction(formData: FormData) {
  const plan = uuidSchema.safeParse(formData.get("planId"));
  if (!plan.success) backError("/manage/maintenance", "plan_invalid");
  const active = formData.get("active") === "true";
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("set_maintenance_plan_active", { p_plan_id: plan.data!, p_active: active });
  if (error) backError("/manage/maintenance", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/maintenance", active ? "plan_resumed" : "plan_paused");
}

/** Link an inspection to a published inspection template (or remove the link). The database checks the template, the plan and the facility's plan. */
export async function setPlanTemplateAction(formData: FormData) {
  const plan = uuidSchema.safeParse(formData.get("planId"));
  if (!plan.success) backError("/manage/maintenance", "plan_invalid");
  const raw = String(formData.get("templateId") ?? "");
  const template = raw === "" ? null : uuidSchema.safeParse(raw);
  if (template && !template.success) backError("/manage/maintenance", "plan_template_invalid");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("set_maintenance_plan_template", { p_plan_id: plan.data!, p_template: template ? template.data! : null });
  if (error) backError("/manage/maintenance", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/maintenance", template ? "plan_template_set" : "plan_template_removed");
}

/** Mark an inspection as a service or a calibration (same schedule, same alerts). */
export async function setPlanTypeAction(formData: FormData) {
  const p = z.object({ planId: uuidSchema, type: z.enum(["inspection", "service", "calibration"]) }).safeParse(Object.fromEntries(formData));
  if (!p.success) backError("/manage/maintenance", "plan_type_invalid");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("set_maintenance_plan_type", { p_plan_id: p.data!.planId, p_type: p.data!.type });
  if (error) backError("/manage/maintenance", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/maintenance", "plan_type_set");
}

/** Set or clear the date an item's warranty ends. */
export async function setWarrantyAction(formData: FormData) {
  const p = z.object({ assetId: uuidSchema, date: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]) }).safeParse(Object.fromEntries(formData));
  if (!p.success) backError("/manage/maintenance", "warranty_invalid");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("set_asset_warranty", { p_asset_id: p.data!.assetId, p_expires: p.data!.date === "" ? null : p.data!.date });
  if (error) backError("/manage/maintenance", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/maintenance", "warranty_saved");
}

/** Say whether staff must add a photo to finish this inspection. */
export async function setPlanPhotoRequiredAction(formData: FormData) {
  const plan = uuidSchema.safeParse(formData.get("planId"));
  if (!plan.success) backError("/manage/maintenance", "plan_invalid");
  const required = formData.get("required") === "true";
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("set_maintenance_plan_evidence_required", { p_plan_id: plan.data!, p_required: required });
  if (error) backError("/manage/maintenance", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/maintenance", required ? "plan_photo_on" : "plan_photo_off");
}

/** Keep one evidence photo beyond the usual 12 months (or stop keeping it). */
export async function keepPhotoAction(formData: FormData) {
  const photo = uuidSchema.safeParse(formData.get("photoId"));
  const run = uuidSchema.safeParse(formData.get("runId"));
  if (!photo.success || !run.success) backError("/manage/maintenance", "photo_unavailable");
  const keep = formData.get("keep") === "true";
  const back = `/manage/maintenance/runs/${run.data!}`;
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("inspection_evidence_keep", { p_evidence: photo.data!, p_keep: keep });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk(back, keep ? "photo_kept" : "photo_unkept");
}

/** Resolve a review item (an inspection that looked unusual) with a note saying what the manager found. */
export async function resolveFlagAction(formData: FormData) {
  const flag = uuidSchema.safeParse(formData.get("flagId"));
  const run = uuidSchema.safeParse(formData.get("runId"));
  const note = z.string().trim().min(5).max(300).safeParse(formData.get("note"));
  if (!flag.success || !run.success) backError("/manage/maintenance", "run_review_invalid");
  const back = `/manage/maintenance/runs/${run.data!}`;
  if (!note.success) backError(back, "flag_note_invalid");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("inspection_flag_resolve", { p_flag: flag.data!, p_note: note.data! });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk(back, "flag_resolved");
}

/** A supervisor verifies a finished staff inspection, or records that it was not accepted (with a reason). Changes nothing else. */
export async function verifyRunAction(formData: FormData) {
  const run = uuidSchema.safeParse(formData.get("runId"));
  const decision = z.enum(["verified", "not_accepted"]).safeParse(formData.get("decision"));
  if (!run.success || !decision.success) backError("/manage/maintenance", "run_review_invalid");
  const back = `/manage/maintenance/runs/${run.data!}`;
  const note = String(formData.get("note") ?? "").trim().slice(0, 300) || null;
  if (decision.data === "not_accepted" && (note ?? "").length < 5) backError(back, "run_review_invalid");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("inspection_verify", { p_run: run.data!, p_decision: decision.data, p_note: note });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk(back, decision.data === "verified" ? "run_verified" : "run_not_accepted");
}

// -------------------------------------------------------------- facilities

/** Chooses the facility to work in. The id is checked against what row level security lets this person see before it is remembered. */
export async function switchFacilityAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("facilityId"));
  const back = safeReturn(formData.get("returnTo"), "/manage");
  if (!id.success) backError(back, "unknown_facility");
  const { supabase } = await getManagerContext();
  const { data } = await supabase.from("facilities").select("id").eq("id", id.data!).maybeSingle();
  if (!data) backError(back, "unknown_facility");
  (await cookies()).set(ACTIVE_FACILITY_COOKIE, id.data!, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/manage", maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/manage", "layout");
  redirect(back);
}

const facilitySchema = z.object({ name: z.string().trim().min(1).max(120), timezone: z.string().trim().min(1).max(64) });

export async function createFacilityAction(formData: FormData) {
  const parsed = facilitySchema.safeParse({ name: formData.get("name"), timezone: formData.get("timezone") });
  if (!parsed.success) backError("/manage/facilities", "facility_invalid");
  const { supabase, orgId } = await getManagerContext();
  const { error } = await supabase.rpc("create_facility", { p_org: orgId, p_name: parsed.data!.name, p_timezone: parsed.data!.timezone });
  if (error) backError("/manage/facilities", errorCodeFromDb(error.message));
  await syncFacilityQuantity(orgId);   // prices are per facility: the subscription now charges for one more (prorated, on the next invoice)
  revalidatePath("/manage", "layout");
  backOk("/manage/facilities", "facility_created");
}

export async function updateFacilityAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("facilityId"));
  const parsed = facilitySchema.safeParse({ name: formData.get("name"), timezone: formData.get("timezone") });
  if (!id.success || !parsed.success) backError("/manage/facilities", "facility_invalid");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("update_facility", { p_facility_id: id.data!, p_name: parsed.data!.name, p_timezone: parsed.data!.timezone });
  if (error) backError("/manage/facilities", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/facilities", "facility_updated");
}

export async function assignStaffAction(formData: FormData) {
  const staff = uuidSchema.safeParse(formData.get("staffId"));
  const facility = uuidSchema.safeParse(formData.get("facilityId"));
  if (!staff.success || !facility.success) backError("/manage/staff", "unknown_person");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("assign_staff_to_facility", { p_staff_id: staff.data!, p_facility_id: facility.data! });
  if (error) backError("/manage/staff", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/staff", "staff_assigned");
}

/** Replaces the text of one history or inspection note with a fixed phrase. The record of what happened stays. */
export async function redactNoteAction(formData: FormData) {
  const back = safeReturn(formData.get("return"), "/manage/history");
  const id = uuidSchema.safeParse(formData.get("id"));
  const kind = z.enum(["event", "inspection"]).safeParse(formData.get("kind"));
  if (!id.success || !kind.success) backError(back, "note_invalid");
  const { supabase } = await getManagerContext();
  const { error } = kind.data === "event"
    ? await supabase.rpc("redact_event_note", { p_event_id: id.data! })
    : await supabase.rpc("redact_inspection_note", { p_record_id: id.data! });
  if (error) backError(back, "note_invalid");
  revalidatePath("/manage", "layout");
  backOk(back, "note_removed");
}

/** Retires the item here and creates a new one (new label) at another facility. History stays where it happened. */
export async function moveAssetAction(formData: FormData) {
  const asset = uuidSchema.safeParse(formData.get("assetId"));
  const to = uuidSchema.safeParse(formData.get("toFacility"));
  const back = asset.success ? `/manage/assets/${asset.data}` : "/manage/assets";
  if (!asset.success || !to.success) backError("/manage/assets", "unknown_item");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("move_asset", { p_asset_id: asset.data!, p_to_facility: to.data! });
  if (error) backError(back, errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/assets", "asset_moved");
}

/** Owners and administrators only. Needs the facility name typed exactly. Nothing is deleted. */
export async function archiveFacilityAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("facilityId"));
  if (!id.success) backError("/manage/facilities", "facility_invalid");
  const { supabase, orgId } = await getManagerContext();
  const { error } = await supabase.rpc("archive_facility", { p_facility_id: id.data!, p_confirm_name: String(formData.get("confirmName") ?? "").slice(0, 200) });
  if (error) backError("/manage/facilities", errorCodeFromDb(error.message));
  await syncFacilityQuantity(orgId);   // one facility fewer: a prorated credit on the next invoice
  (await cookies()).delete(ACTIVE_FACILITY_COOKIE);
  revalidatePath("/manage", "layout");
  backOk("/manage", "facility_archived");
}

const ROLES = ["owner", "org_admin", "regional_manager", "facility_manager", "viewer", "maintenance_technician", "maintenance_coordinator", "auditor", "shift_coordinator"] as const;

export async function setMemberRoleAction(formData: FormData) {
  const user = uuidSchema.safeParse(formData.get("userId"));
  const role = z.enum(ROLES).safeParse(formData.get("role"));
  if (!user.success || !role.success) backError("/manage/team", "team_invalid");
  const { supabase, orgId } = await getManagerContext();
  const { error } = await supabase.rpc("set_member_role", { p_org: orgId, p_user: user.data!, p_role: role.data! });
  if (error) backError("/manage/team", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/team", "member_role_saved");
}

export async function setMemberFacilityAction(formData: FormData) {
  const user = uuidSchema.safeParse(formData.get("userId"));
  const facility = uuidSchema.safeParse(formData.get("facilityId"));
  if (!user.success || !facility.success) backError("/manage/team", "team_invalid");
  const { supabase, orgId } = await getManagerContext();
  const { error } = await supabase.rpc("set_facility_grant", { p_org: orgId, p_user: user.data!, p_facility: facility.data!, p_granted: formData.get("granted") === "yes" });
  if (error) backError("/manage/team", errorCodeFromDb(error.message));
  revalidatePath("/manage", "layout");
  backOk("/manage/team", "member_access_saved");
}
