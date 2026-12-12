import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { passkeyConfigNow } from "@/lib/staff-passkeys-server";
import type { PasskeyRevokedReason } from "@/lib/staff-passkeys-labels";

/** Manager view of staff passkeys. Labels and dates only: no keys, credential ids or biometrics are ever returned. */
export interface StaffPasskeySummary {
  staff_id: string;
  display_name: string;
  employee_ref: string | null;
  /** False for someone who has left: their passkeys are already switched off. */
  staff_active: boolean;
  active_passkeys: number;
  last_used_at: string | null;
}
export interface StaffPasskeyDetail {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  device_type: "singleDevice" | "multiDevice" | null;
  backed_up: boolean;
  revoked_at: string | null;
  revoked_reason: PasskeyRevokedReason | null;
}

/** Whether this site offers passkeys. The Staff page can hide everything passkey-related when this is false. */
export function passkeysOffered(): boolean {
  return passkeyConfigNow().enabled;
}

/** Every active member of staff at the facility and how many working passkeys they have. Needs the "manage staff" permission. */
export async function loadStaffPasskeys(supabase: SupabaseClient, facilityId: string): Promise<StaffPasskeySummary[]> {
  return (await loadStaffPasskeysResult(supabase, facilityId)).rows;
}

/** Same list, but says whether the lookup itself failed, so a screen can tell "could not check" from "nobody has one". Includes people who have left. */
export async function loadStaffPasskeysResult(supabase: SupabaseClient, facilityId: string): Promise<{ ok: boolean; rows: StaffPasskeySummary[] }> {
  const { data, error } = await supabase.rpc("list_staff_passkeys", { p_facility_id: facilityId });
  if (error || !Array.isArray(data)) return { ok: false, rows: [] };
  return { ok: true, rows: data as StaffPasskeySummary[] };
}

/** One person's passkeys, newest first, including ones already switched off (with the reason). */
export async function loadStaffPasskeyDetails(supabase: SupabaseClient, staffId: string): Promise<StaffPasskeyDetail[]> {
  const { data, error } = await supabase.rpc("staff_passkey_details", { p_staff_id: staffId });
  if (error || !Array.isArray(data)) return [];
  return data as StaffPasskeyDetail[];
}
