"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { friendlyDbError, getManagerContext } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { createStaffWithPin, resetStaffPin } from "@/lib/staff-service";
import { newToken, sha256Hex } from "@/lib/tokens";
import { assetSchema, kioskSchema, staffSchema, uuidSchema } from "@/lib/validators";
import { serverEnv } from "@/lib/env";

/** Only same-site /manage paths are valid return targets (no open redirects). */
function safeReturn(value: FormDataEntryValue | null, fallback: string): string {
  const v = typeof value === "string" ? value : "";
  return /^\/manage(\/[A-Za-z0-9_\-/]*)?$/.test(v) ? v : fallback;
}
function backWith(path: string, key: "error" | "ok", text: string): never {
  redirect(`${path}?${key}=${encodeURIComponent(text)}`);
}

// ------------------------------------------------------------------ assets

export async function createAssetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = assetSchema.safeParse({ name: formData.get("name"), category: formData.get("category") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("create_asset", { p_facility_id: facility.id, p_name: parsed.data.name, p_category: parsed.data.category });
  if (error) return { error: friendlyDbError(error.message) };
  revalidatePath("/manage", "layout");
  return { ok: true, message: `Added "${parsed.data.name}". Print its QR label from the list below.` };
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
  if (!parsed.success) backWith(back, "error", "Unknown item.");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("manager_asset_action", { p_asset_id: parsed.data!.assetId, p_action: parsed.data!.action, p_note: parsed.data!.note ?? null });
  if (error) backWith(back, "error", friendlyDbError(error.message));
  revalidatePath("/manage", "layout");
  const done = { resolve_fault: "Fault marked as resolved.", retire: "Item retired.", rotate_qr: "New QR token created. Print a new label: the old one no longer works.", force_return: "Item marked as returned." } as const;
  backWith(back, "ok", done[parsed.data!.action]);
}

// ------------------------------------------------------------------- staff

export async function createStaffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = staffSchema.safeParse({ displayName: formData.get("displayName") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter a name." };
  const { supabase, facility } = await getManagerContext();
  const r = await createStaffWithPin(supabase, facility.id, parsed.data.displayName);
  if (!r.ok) return { error: friendlyDbError(r.error) };
  revalidatePath("/manage/staff");
  return { ok: true, message: `${parsed.data.displayName} added.`, secret: { label: `PIN for ${parsed.data.displayName}`, value: r.pin } };
}

export async function resetPinAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  if (!id.success) return { error: "Unknown person." };
  const name = String(formData.get("displayName") ?? "").slice(0, 80);
  const { supabase, facility } = await getManagerContext();
  const r = await resetStaffPin(supabase, facility.id, id.data);
  if (!r.ok) return { error: friendlyDbError(r.error) };
  revalidatePath("/manage/staff");
  return { ok: true, secret: { label: `New PIN${name ? ` for ${name}` : ""}`, value: r.pin } };
}

export async function setStaffActiveAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("staffId"));
  const active = formData.get("active") === "true";
  if (!id.success) backWith("/manage/staff", "error", "Unknown person.");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("set_staff_active", { p_staff_id: id.data!, p_active: active });
  if (error) backWith("/manage/staff", "error", friendlyDbError(error.message));
  revalidatePath("/manage/staff");
  backWith("/manage/staff", "ok", active ? "Reactivated." : "Deactivated. Their PIN no longer works.");
}

// ----------------------------------------------------------------- kiosks

function enrolLink(token: string) {
  return `${serverEnv().APP_URL}/kiosk/enrol/${token}`;
}

export async function createKioskAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = kioskSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter a name." };
  const { supabase, facility } = await getManagerContext();
  const token = newToken();
  const { error } = await supabase.rpc("create_kiosk", { p_facility_id: facility.id, p_name: parsed.data.name, p_enrol_hash: sha256Hex(token) });
  if (error) return { error: friendlyDbError(error.message) };
  revalidatePath("/manage/kiosks");
  return { ok: true, secret: { label: "One-time enrolment link (valid 24 hours)", value: enrolLink(token) } };
}

export async function reissueKioskAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = uuidSchema.safeParse(formData.get("kioskId"));
  if (!id.success) return { error: "Unknown tablet." };
  const { supabase } = await getManagerContext();
  const token = newToken();
  const { error } = await supabase.rpc("reissue_kiosk_enrolment", { p_kiosk_id: id.data, p_enrol_hash: sha256Hex(token) });
  if (error) return { error: friendlyDbError(error.message) };
  revalidatePath("/manage/kiosks");
  return { ok: true, secret: { label: "New one-time enrolment link (valid 24 hours). The tablet stops working until it is used.", value: enrolLink(token) } };
}

export async function revokeKioskAction(formData: FormData) {
  const id = uuidSchema.safeParse(formData.get("kioskId"));
  if (!id.success) backWith("/manage/kiosks", "error", "Unknown tablet.");
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("revoke_kiosk", { p_kiosk_id: id.data! });
  if (error) backWith("/manage/kiosks", "error", friendlyDbError(error.message));
  revalidatePath("/manage/kiosks");
  backWith("/manage/kiosks", "ok", "Tablet switched off.");
}

// -------------------------------------------------------------- PIN lockout

export async function clearPinLockoutAction() {
  const { supabase, facility } = await getManagerContext();
  const { error } = await supabase.rpc("clear_pin_lockout", { p_facility_id: facility.id });
  if (error) backWith("/manage/staff", "error", friendlyDbError(error.message));
  revalidatePath("/manage", "layout");
  backWith("/manage/staff", "ok", "PIN entry unlocked. The wrong attempts stay in the record.");
}
