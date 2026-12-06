"use server";
import { revalidatePath } from "next/cache";
import { getManagerContext } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { dockCreateSchema, dockError, phoneFormSchema, phoneStateSchema, reasonSchema, settingsSchema } from "@/lib/dock";
import { uuidSchema } from "@/lib/validators";

/**
 * Every equipment-allocation change goes through one database function that re-checks the manager's permission for this facility,
 * validates the rules, and writes the audit entry (who, what, before and after, why). The checks here only give friendlier errors first;
 * nothing the browser sends (facility, organisation, permission) is trusted.
 */
async function run(rpc: string, build: (facilityId: string) => Record<string, unknown>, message: string): Promise<FormState> {
  const { supabase, can, facility } = await getManagerContext();
  if (!can("manage_allocation")) return { error: "You don't have access to change equipment allocation." };
  const { error } = await supabase.rpc(rpc as never, build(facility.id) as never);
  if (error) return { error: dockError(error.message) };
  revalidatePath("/manage/equipment");
  revalidatePath("/manage/readiness");
  return { ok: true, message };
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const ids = (f: FormData, k: string) => f.getAll(k).map(String).filter((v) => uuidSchema.safeParse(v).success);
const id = (f: FormData, k: string) => { const v = uuidSchema.safeParse(f.get(k)); return v.success ? v.data : null; };
const bad = (m: string): FormState => ({ error: m });

export async function addPhoneAction(_p: FormState, f: FormData): Promise<FormState> {
  const v = phoneFormSchema.safeParse({ name: str(f, "name"), phoneNumber: str(f, "phoneNumber"), extension: str(f, "extension"), description: str(f, "description") });
  if (!v.success) return bad(v.error.issues[0]?.message ?? "Please check the form.");
  return run("dock_phone_add", (fac) => ({ p_facility: fac, p_name: v.data.name, p_phone_number: v.data.phoneNumber, p_extension: v.data.extension, p_description: v.data.description }), `${v.data.name} added.`);
}

export async function updatePhoneAction(_p: FormState, f: FormData): Promise<FormState> {
  const asset = id(f, "assetId");
  const v = phoneFormSchema.safeParse({ name: str(f, "name"), phoneNumber: str(f, "phoneNumber"), extension: str(f, "extension"), description: str(f, "description") });
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!asset || !v.success) return bad(v.success ? "Choose a phone." : v.error.issues[0]?.message ?? "Please check the form.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_phone_update", () => ({ p_asset: asset, p_name: v.data.name, p_phone_number: v.data.phoneNumber, p_extension: v.data.extension, p_description: v.data.description, p_reason: reason.data }), "Phone details saved.");
}

export async function setPhoneStateAction(_p: FormState, f: FormData): Promise<FormState> {
  const asset = id(f, "assetId");
  const state = phoneStateSchema.safeParse(str(f, "state"));
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!asset || !state.success) return bad("Choose a phone and what to do with it.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_phone_set_state", () => ({ p_asset: asset, p_state: state.data, p_reason: reason.data }), "Phone updated.");
}

export async function replacePhoneAction(_p: FormState, f: FormData): Promise<FormState> {
  const asset = id(f, "assetId");
  const v = phoneFormSchema.safeParse({ name: str(f, "name"), phoneNumber: str(f, "phoneNumber"), extension: str(f, "extension"), description: str(f, "description") });
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!asset || !v.success) return bad(v.success ? "Choose a phone." : v.error.issues[0]?.message ?? "Please check the form.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_phone_replace", () => ({ p_old: asset, p_name: v.data.name, p_phone_number: v.data.phoneNumber, p_extension: v.data.extension, p_description: v.data.description, p_reason: reason.data }),
    "Handset replaced. The old one is retired with its history kept, and the new one has the same bay and allocation.");
}

export async function setAllocationAction(_p: FormState, f: FormData): Promise<FormState> {
  const asset = id(f, "assetId");
  const mode = str(f, "mode");
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!asset || !["dedicated", "restricted", "pool", "none"].includes(mode)) return bad("Choose a phone and who it is for.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_allocation_set", () => ({
    p_asset: asset, p_mode: mode, p_pool: id(f, "poolId"), p_fallback: null,
    p_role_ids: ids(f, "roleIds"), p_staff_ids: ids(f, "staffIds"), p_reason: reason.data,
  }), "Allocation saved. It applies to the next request. Anyone already holding this phone keeps it.");
}

/** Several phones at once: dedicated to designations (for example RN, EN, Team Leader), into a pool (for example the PCA pool), or not managed. All or nothing. */
export async function bulkAllocationAction(_p: FormState, f: FormData): Promise<FormState> {
  const assets = ids(f, "assetIds");
  const mode = str(f, "mode");
  const roleNames = f.getAll("roleNames").map(String).map((r) => r.trim()).filter((r) => r.length > 0 && r.length <= 80).slice(0, 20);
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (assets.length === 0) return bad("Tick at least one phone.");
  if (assets.length > 200) return bad("Choose up to 200 phones at a time.");
  if (!["dedicated", "restricted", "pool", "none"].includes(mode)) return bad("Choose what the phones are for.");
  if ((mode === "dedicated" || mode === "restricted") && roleNames.length === 0) return bad("Tick at least one designation.");
  if (mode === "pool" && !id(f, "poolId")) return bad("Choose a pool.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_allocation_set_bulk", (facilityId) => ({
    p_facility: facilityId, p_assets: assets, p_mode: mode, p_pool: mode === "pool" ? id(f, "poolId") : null,
    p_role_keys: mode === "dedicated" || mode === "restricted" ? roleNames : [], p_reason: reason.data,
  }), `${assets.length} phone${assets.length === 1 ? "" : "s"} updated. It applies to the next request. Anyone already holding one keeps it.`);
}

export async function savePoolAction(_p: FormState, f: FormData): Promise<FormState> {
  const name = str(f, "name").trim();
  if (!name) return bad("Enter a pool name.");
  return run("dock_pool_save", (fac) => ({
    p_facility: fac, p_pool: id(f, "poolId"), p_name: name, p_is_open: f.get("isOpen") === "on", p_role_ids: ids(f, "roleIds"),
    p_fallback: null, p_active: f.get("activeField") ? f.get("active") === "on" : true,
  }), "Pool saved.");
}

export async function tempAssignAction(_p: FormState, f: FormData): Promise<FormState> {
  const asset = id(f, "assetId"), staff = id(f, "staffId");
  const hours = Number(f.get("hours"));
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!asset || !staff || !Number.isFinite(hours) || hours < 1 || hours > 24 * 31) return bad("Choose a phone, a person and how long (1 hour to 31 days).");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_temp_assign", () => ({ p_asset: asset, p_staff: staff, p_ends_at: new Date(Date.now() + hours * 3_600_000).toISOString(), p_reason: reason.data }), "Temporary assignment made.");
}

export async function tempRevokeAction(_p: FormState, f: FormData): Promise<FormState> {
  const t = id(f, "tempId");
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!t) return bad("Choose an assignment.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_temp_revoke", () => ({ p_temp: t, p_reason: reason.data }), "Temporary assignment ended.");
}

export async function saveRoleAction(_p: FormState, f: FormData): Promise<FormState> {
  const label = str(f, "label").trim();
  const kind = str(f, "kind");
  const group = str(f, "group").trim() || "Other";
  if (!label || !["professional", "operational"].includes(kind)) return bad("Enter a role name and choose its type.");
  return run("dock_role_save", (fac) => ({ p_facility: fac, p_role: id(f, "roleId"), p_label: label, p_kind: kind, p_group: group, p_active: f.get("active") !== "off" }), "Role saved.");
}

export async function assignStaffRoleAction(_p: FormState, f: FormData): Promise<FormState> {
  const staff = id(f, "staffId"), role = id(f, "roleId");
  const assignment = str(f, "assignment");
  if (!staff || !role || !["primary", "acting"].includes(assignment)) return bad("Choose a person, a role and the type.");
  const hours = Number(f.get("hours") || 0);
  const ends = assignment === "acting" && hours > 0 ? new Date(Date.now() + hours * 3_600_000).toISOString() : null;
  return run("dock_staff_role_assign", () => ({ p_staff: staff, p_role: role, p_assignment: assignment, p_ends_at: ends, p_reason: str(f, "reason").trim() || null }), "Role added.");
}

export async function removeStaffRoleAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = id(f, "assignmentId");
  if (!a) return bad("Choose a role to remove.");
  return run("dock_staff_role_remove", () => ({ p_assignment: a, p_reason: str(f, "reason").trim() || null }), "Role removed.");
}

export async function cancelReservationAction(_p: FormState, f: FormData): Promise<FormState> {
  const r = id(f, "reservationId");
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!r) return bad("Choose a reservation.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_reservation_cancel", () => ({ p_reservation: r, p_reason: reason.data }), "Reservation cancelled.");
}

export async function resolveReconciliationAction(_p: FormState, f: FormData): Promise<FormState> {
  const r = id(f, "reservationId");
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!r) return bad("Choose an item to resolve.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return run("dock_reconcile_resolve", () => ({ p_reservation: r, p_reason: reason.data }), "Marked as checked.");
}

export async function saveSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const battery = str(f, "minBattery").trim();
  const v = settingsSchema.safeParse({
    seconds: f.get("seconds"), reminderMinutes: f.get("reminderMinutes"), manual: f.get("manual") === "on", requireHardware: f.get("requireHardware") === "on",
    minBattery: battery === "" ? null : battery,
  });
  if (!v.success) return bad(v.error.issues[0]?.message ?? "Please check the numbers.");
  return run("dock_settings_set", (fac) => ({ p_facility: fac, p_seconds: v.data.seconds, p_manual: v.data.manual, p_reminder: v.data.reminderMinutes, p_require_hardware: v.data.requireHardware, p_min_battery: v.data.minBattery }), "Settings saved.");
}

export async function createDockAction(_p: FormState, f: FormData): Promise<FormState> {
  const v = dockCreateSchema.safeParse({ name: str(f, "name"), model: str(f, "model"), capacity: str(f, "capacity") });
  if (!v.success) return bad(v.error.issues[0]?.message ?? "Please check the form.");
  return run("dock_create", (fac) => ({ p_facility: fac, p_name: v.data.name, p_capacity: v.data.capacity, p_model: v.data.model }), "Dock added.");
}

export async function assignBayAction(_p: FormState, f: FormData): Promise<FormState> {
  const dock = id(f, "dockId"), asset = id(f, "assetId");
  const bay = Number(f.get("bay"));
  if (!dock || !asset || !Number.isInteger(bay) || bay < 1) return bad("Choose a dock, a compartment number and a phone.");
  return run("dock_assign_bay", () => ({ p_dock: dock, p_bay: bay, p_asset: asset }), "Compartment saved.");
}

export async function clearBayAction(_p: FormState, f: FormData): Promise<FormState> {
  const dock = id(f, "dockId");
  const bay = Number(f.get("bay"));
  if (!dock || !Number.isInteger(bay) || bay < 1) return bad("Choose a compartment.");
  return run("dock_clear_bay", () => ({ p_dock: dock, p_bay: bay }), "Compartment emptied.");
}
