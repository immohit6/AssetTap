import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/env";
import { runBulkImport, type BulkRpc, type ImportMode } from "@/lib/bulk-staff";
import { generatePin, hashPin } from "@/lib/pin";
import type { ImportRow } from "@/lib/staff-import";

type Result = { ok: true; pin: string; staffId?: string } | { ok: false; error: string };

/** PINs are unique per facility: on a collision (23505) just draw another random PIN. */
async function withFreshPin(write: (hash: string) => Promise<{ error: { code?: string; message?: string } | null; id?: string }>, facilityId: string): Promise<Result> {
  const pepper = serverEnv().PIN_PEPPER;
  for (let attempt = 0; attempt < 12; attempt++) {
    const pin = generatePin();
    const { error, id } = await write(hashPin(pepper, facilityId, pin));
    if (!error) return { ok: true, pin, staffId: id };
    if (error.code !== "23505") return { ok: false, error: error.message ?? "Could not save the PIN." };
  }
  return { ok: false, error: "Could not find a free PIN. Please try again." };
}

export function createStaffWithPin(supabase: SupabaseClient, facilityId: string, displayName: string) {
  return withFreshPin(async (hash) => {
    const { data, error } = await supabase.rpc("create_staff", { p_facility_id: facilityId, p_display_name: displayName, p_pin_hash: hash });
    return { error, id: data as string | undefined };
  }, facilityId);
}

export function resetStaffPin(supabase: SupabaseClient, facilityId: string, staffId: string) {
  return withFreshPin(async (hash) => {
    const { error } = await supabase.rpc("set_staff_pin", { p_staff_id: staffId, p_pin_hash: hash });
    return { error };
  }, facilityId);
}

/** Bulk create from a validated spreadsheet. PINs are generated and hashed here, with the server-only pepper. */
export function bulkCreateStaff(rows: ImportRow[], facilityId: string, rpc: BulkRpc, mode: ImportMode) {
  return runBulkImport({ rows, facilityId, pepper: serverEnv().PIN_PEPPER, rpc, mode });
}
