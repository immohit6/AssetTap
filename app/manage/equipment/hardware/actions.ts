"use server";
import { revalidatePath } from "next/cache";
import { getManagerContext } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { DOCK_MODELS, EMERGENCY_STATES, dockError, reasonSchema } from "@/lib/dock";
import { zonedDayEndUtc, zonedDayStartUtc } from "@/lib/time";
import { uuidSchema } from "@/lib/validators";

/**
 * Hardware, station, role and emergency changes. Each one calls a database function that re-checks the manager's permission for this
 * facility, validates the rules and writes the audit entry. The checks here only give friendlier errors first.
 */
type Ctx = Awaited<ReturnType<typeof getManagerContext>>;
async function call(rpc: string, args: (c: Ctx) => Record<string, unknown>, ok: (data: Record<string, unknown>) => FormState, perm: "manage_allocation" | "manage_kiosks" = "manage_allocation"): Promise<FormState> {
  const c = await getManagerContext();
  if (!c.can(perm)) return { error: "You don't have access to change this." };
  const { data, error } = await c.supabase.rpc(rpc as never, args(c) as never);
  if (error) return { error: dockError(error.message) };
  const d = (data ?? {}) as Record<string, unknown>;
  if (d.ok === false) return { error: String(d.message ?? "That could not be done.") };
  for (const p of ["/manage/equipment", "/manage/equipment/hardware", "/manage/readiness", "/manage/kiosks", "/manage/staff"]) revalidatePath(p);
  return ok(d);
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const id = (f: FormData, k: string) => { const v = uuidSchema.safeParse(f.get(k)); return v.success ? v.data : null; };
const bad = (m: string): FormState => ({ error: m });

export async function setHandsetTypeAction(_p: FormState, f: FormData): Promise<FormState> {
  const asset = id(f, "assetId"); const t = str(f, "handsetType");
  if (!asset || ![...DOCK_MODELS, ""].includes(t as never)) return bad("Choose a phone and DECT or Android.");
  return call("dock_phone_set_type", () => ({ p_asset: asset, p_type: t || null }), () => ({ ok: true, message: "Handset type saved." }));
}

export async function registerControllerAction(_p: FormState, f: FormData): Promise<FormState> {
  const dock = id(f, "dockId"); const label = str(f, "label").trim();
  if (!dock || !label) return bad("Choose a dock and name the controller.");
  return call("dock_controller_register", () => ({ p_dock: dock, p_label: label }), (d) => ({
    ok: true, message: "Controller registered. Copy the secret now: it is shown once and is never stored in readable form.",
    secret: { label: "Controller secret (shown once)", value: String(d.secret ?? "") },
  }));
}

export async function revokeControllerAction(_p: FormState, f: FormData): Promise<FormState> {
  const c = id(f, "controllerId"); const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!c) return bad("Choose a controller.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return call("dock_controller_revoke", () => ({ p_controller: c, p_reason: reason.data }), () => ({ ok: true, message: "Controller revoked. The dock stays in secured use: its phones still cannot be collected by scanning. Register a replacement controller, or end secured use if the dock has been removed." }));
}

export async function unsecureDockAction(_p: FormState, f: FormData): Promise<FormState> {
  const d = id(f, "dockId"); const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!d) return bad("Choose a dock.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return call("dock_unsecure", () => ({ p_dock: d, p_reason: reason.data }), () => ({ ok: true, message: "Secured use ended. Phones in this dock can be collected by scanning again." }));
}

export async function setStationAction(_p: FormState, f: FormData): Promise<FormState> {
  const kiosk = id(f, "kioskId"); const dockRaw = str(f, "dockId"); const dock = dockRaw ? id(f, "dockId") : null;
  if (!kiosk || (dockRaw && !dock)) return bad("Choose a tablet and a dock.");
  return call("dock_kiosk_station_set", () => ({ p_kiosk: kiosk, p_dock: dock }), () => ({ ok: true, message: dock ? "Station saved." : "This tablet now serves the whole facility." }), "manage_allocation");
}

export async function telemetrySettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const n = Number(f.get("seconds"));
  if (!Number.isInteger(n) || n < 15 || n > 3600) return bad("Enter a whole number of seconds from 15 to 3600.");
  return call("dock_telemetry_settings_set", (c) => ({ p_facility: c.facility.id, p_seconds: n }), () => ({ ok: true, message: "Saved." }));
}

export async function setupRequiredAction(_p: FormState, f: FormData): Promise<FormState> {
  const on = f.get("on") === "on";
  return call("dock_setup_required_set", (c) => ({ p_facility: c.facility.id, p_on: on }), () => ({ ok: true, message: on ? "Phones must now be set up before staff can collect them." : "Phones that are not set up can be collected again." }));
}

export async function emergencyCustodyAction(_p: FormState, f: FormData): Promise<FormState> {
  const asset = id(f, "assetId"); const staff = id(f, "staffId"); const state = str(f, "hardwareState");
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!asset || !staff || (!(state in EMERGENCY_STATES) && state !== "manager_saw_removed")) return bad("Choose the phone, the person and what the dock was doing.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return call("dock_emergency_custody", () => ({ p_asset: asset, p_staff: staff, p_reason: reason.data, p_hardware_state: state }), () => ({ ok: true, message: "Recorded as an emergency handover. It is kept in the history with your name and the reason." }));
}

export async function emergencyReturnAction(_p: FormState, f: FormData): Promise<FormState> {
  const asset = id(f, "assetId"); const state = str(f, "hardwareState");
  const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!asset || (!(state in EMERGENCY_STATES) && state !== "manager_saw_returned")) return bad("Choose the phone and what the dock was doing.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return call("dock_emergency_return", () => ({ p_asset: asset, p_reason: reason.data, p_hardware_state: state }), () => ({ ok: true, message: "Recorded as an emergency return. It is kept in the history with your name and the reason." }));
}

export async function setDesignationAction(_p: FormState, f: FormData): Promise<FormState> {
  const staff = id(f, "staffId"); const role = id(f, "roleId"); const reason = reasonSchema.safeParse(str(f, "reason"));
  if (!staff || !role) return bad("Choose a person and a role.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  return call("dock_staff_designation_set", () => ({ p_staff: staff, p_role: role, p_reason: reason.data }), (d) => ({ ok: true, message: d.changed === false ? "They already have that designation." : "Professional designation saved." }));
}

export async function setActingAction(_p: FormState, f: FormData): Promise<FormState> {
  const staff = id(f, "staffId"); const role = id(f, "roleId"); const reason = reasonSchema.safeParse(str(f, "reason"));
  const start = str(f, "startDate"); const end = str(f, "endDate");
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!staff || !role) return bad("Choose a person and a role.");
  if (!date.test(end)) return bad("Choose the last day. An acting responsibility always ends.");
  if (start && !date.test(start)) return bad("The start date is not a date.");
  if (!reason.success) return bad(reason.error.issues[0]!.message);
  const c = await getManagerContext();
  const tz = c.facility.timezone;
  // starting today means starting now; a later day starts at the beginning of that day in the facility's time zone
  const startAt = start && zonedDayStartUtc(start, tz).getTime() > Date.now() ? zonedDayStartUtc(start, tz) : null;
  const endAt = new Date(zonedDayEndUtc(end, tz).getTime() - 1000);
  return call("dock_staff_acting_set", () => ({ p_staff: staff, p_role: role, p_starts_at: startAt?.toISOString() ?? null, p_ends_at: endAt.toISOString(), p_reason: reason.data }), () => ({ ok: true, message: "Acting responsibility saved. It ends by itself." }));
}
