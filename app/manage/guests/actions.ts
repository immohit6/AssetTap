"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getManagerContext } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { GUEST_PRESETS, generateGuestRef, guestFormSchema, resolveWindow } from "@/lib/guests";
import { formatSetupCode, generateSetupCode } from "@/lib/pin";
import { setupHashFor } from "@/lib/staff-service";
import { uuidSchema } from "@/lib/validators";

/**
 * The guest functions raise short plain-English messages ("Access can last at most 90 days"). Those are safe to show; anything
 * that looks like a database internal is replaced. Never shows constraint, column or function names.
 */
function guestError(message: string | undefined): string {
  if (!message) return "Something went wrong. Please try again.";
  if (/Not authorised/i.test(message)) return "You don't have access to do that for this facility.";
  if (/duplicate key|unique/i.test(message)) return "That Employee ID is already in use. Please try again.";
  if (/violates|constraint|function|relation|column|syntax|permission denied|schema/i.test(message) || message.length > 200) return "Something went wrong. Please try again.";
  return message;
}

const list = (formData: FormData, name: string) => formData.getAll(name).map(String).map((v) => v.trim()).filter(Boolean);
const textList = (value: FormDataEntryValue | null) => String(value ?? "").split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
const iso = (d: Date) => d.toISOString();
/** The form's date-time fields are in the facility's time zone. Converted here, on the server, so the browser's clock is never trusted. */
function zoned(value: FormDataEntryValue | null, timeZone: string): Date | undefined {
  const raw = String(value ?? "").trim();
  if (!raw) return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(raw);
  if (!m) return undefined;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offset = (t: number) => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(t));
    const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)])) as Record<string, number>;
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - t;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);   // second pass settles daylight-saving edges
  return new Date(t);
}

export async function addGuestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, facility, orgId } = await getManagerContext();
  const parsed = guestFormSchema.safeParse({
    name: formData.get("name"), category: formData.get("category"), agencyName: formData.get("agencyName") || undefined,
    preset: formData.get("preset"),
    startsAt: zoned(formData.get("startsAt"), facility.timezone), expiresAt: zoned(formData.get("expiresAt"), facility.timezone),
    categories: [...list(formData, "categories"), ...textList(formData.get("otherCategories"))],
    assetIds: list(formData, "assetIds"), reason: formData.get("reason") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Please check the form." };
  const v = parsed.data;
  const { startsAt, expiresAt } = resolveWindow(v);
  const ref = generateGuestRef();
  const code = generateSetupCode();
  const { data, error } = await supabase.rpc("guest_register", {
    p_facility: facility.id, p_name: v.name, p_category: v.category, p_agency: v.category === "agency" ? v.agencyName ?? null : null,
    p_employee_ref: ref, p_setup_hash: setupHashFor(orgId, ref, code),
    p_starts_at: iso(startsAt), p_expires_at: iso(expiresAt), p_preset: v.preset,
    p_categories: v.categories, p_asset_ids: v.assetIds, p_reason: v.reason ?? null,
  });
  if (error || !data) return { error: guestError(error?.message) };
  revalidatePath("/manage/guests");
  return {
    ok: true,
    message: `${v.name} added. Give them their Employee ID and this one-time code so they can choose their own PIN.`,
    secret: { label: `Employee ID ${ref}, setup code ${formatSetupCode(code)}`, value: `${ref}  ${formatSetupCode(code)}` },
  };
}

const staffId = (formData: FormData) => uuidSchema.safeParse(formData.get("staffId"));

export async function extendGuestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = staffId(formData);
  const { supabase, facility } = await getManagerContext();
  const to = zoned(formData.get("expiresAt"), facility.timezone);
  if (!id.success || !to) return { error: "Choose the new expiry date and time." };
  const { error } = await supabase.rpc("guest_extend", { p_staff: id.data, p_new_expires: iso(to), p_reason: String(formData.get("reason") ?? "").trim() || null });
  if (error) return { error: guestError(error.message) };
  revalidatePath("/manage/guests");
  return { ok: true, message: "Access extended." };
}

export async function revokeGuestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = staffId(formData);
  const reason = z.string().trim().min(3).max(300).safeParse(formData.get("reason"));
  if (!id.success || !reason.success) return { error: "Give a short reason (at least 3 characters)." };
  const { supabase } = await getManagerContext();
  const { data, error } = await supabase.rpc("guest_revoke", { p_staff: id.data, p_reason: reason.data });
  if (error) return { error: guestError(error.message) };
  revalidatePath("/manage/guests");
  const holding = Number((data as { still_holding?: number } | null)?.still_holding ?? 0);
  return { ok: true, message: holding > 0 ? `Access ended. They still hold ${holding} item${holding === 1 ? "" : "s"}: they can return them, or you can return them for them from the Live board.` : "Access ended." };
}

export async function reauthoriseGuestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = staffId(formData);
  const { supabase, facility } = await getManagerContext();
  const preset = z.enum(GUEST_PRESETS).safeParse(formData.get("preset"));
  if (!id.success || !preset.success) return { error: "Choose how long the access should last." };
  const win = resolveWindow({ preset: preset.data, startsAt: zoned(formData.get("startsAt"), facility.timezone), expiresAt: zoned(formData.get("expiresAt"), facility.timezone) });
  if (!win.startsAt || !win.expiresAt || Number.isNaN(win.expiresAt.getTime())) return { error: "Choose a start and an expiry." };
  const { error } = await supabase.rpc("guest_reauthorise", {
    p_staff: id.data, p_facility: null, p_starts_at: iso(win.startsAt), p_expires_at: iso(win.expiresAt), p_preset: preset.data,
    p_categories: [...list(formData, "categories"), ...textList(formData.get("otherCategories"))], p_asset_ids: list(formData, "assetIds"),
    p_reason: String(formData.get("reason") ?? "").trim() || null,
  });
  if (error) return { error: guestError(error.message) };
  revalidatePath("/manage/guests");
  return { ok: true, message: "New access period authorised. Their Employee ID and PIN are unchanged." };
}

export async function setGuestEquipmentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = staffId(formData);
  if (!id.success) return { error: "Unknown guest." };
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("guest_set_equipment", {
    p_staff: id.data, p_categories: [...list(formData, "categories"), ...textList(formData.get("otherCategories"))], p_asset_ids: list(formData, "assetIds"),
  });
  if (error) return { error: guestError(error.message) };
  revalidatePath("/manage/guests");
  return { ok: true, message: "Equipment saved. It applies on their next scan." };
}

export async function guestSetupCodeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = staffId(formData);
  const ref = String(formData.get("employeeRef") ?? "");
  if (!id.success || !/^G-[A-HJ-NP-Z2-9]{6}$/.test(ref)) return { error: "Unknown guest." };
  const { supabase, orgId } = await getManagerContext();
  const code = generateSetupCode();
  const { error } = await supabase.rpc("guest_issue_setup_code", { p_staff: id.data, p_setup_hash: setupHashFor(orgId, ref, code) });
  if (error) return { error: guestError(error.message) };
  revalidatePath("/manage/guests");
  return { ok: true, secret: { label: "New setup code. Their old PIN no longer works", value: formatSetupCode(code) } };
}

export async function convertGuestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = staffId(formData);
  const reason = z.string().trim().min(3).max(300).safeParse(formData.get("reason"));
  if (!id.success || !reason.success) return { error: "Give a short reason (at least 3 characters)." };
  const { supabase } = await getManagerContext();
  const { error } = await supabase.rpc("guest_convert_permanent", { p_staff: id.data, p_reason: reason.data });
  if (error) return { error: guestError(error.message) };
  revalidatePath("/manage/guests");
  revalidatePath("/manage/staff");
  return { ok: true, message: "Now a permanent employee. Their Employee ID, PIN and all history are kept; they now appear under Staff." };
}
