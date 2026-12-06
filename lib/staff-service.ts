import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/env";
import { runBulkImport, type BulkRpc } from "@/lib/bulk-staff";
import { formatSetupCode, generateSetupCode, hashBadge, hashSetupCode } from "@/lib/pin";
import { normaliseEmployeeRef } from "@/lib/pin-format";
import type { ImportRow } from "@/lib/staff-import";

type Result = { ok: true; code: string; staffId?: string } | { ok: false; error: string };

/** Adds a person and returns the one-time setup code (shown to the manager once; only its hash is stored). */
export async function createStaffWithSetupCode(supabase: SupabaseClient, orgId: string, facilityId: string, displayName: string, employeeRef: string): Promise<Result> {
  const code = generateSetupCode();
  const ref = normaliseEmployeeRef(employeeRef);
  if (!ref) return { ok: false, error: "Invalid Employee ID" };
  const { data, error } = await supabase.rpc("create_staff", {
    p_facility_id: facilityId, p_display_name: displayName, p_employee_ref: employeeRef.trim(),
    p_setup_hash: hashSetupCode(serverEnv().PIN_PEPPER, orgId, ref, code),
  });
  if (error) return { ok: false, error: error.message ?? "Could not add this person." };
  return { ok: true, code: formatSetupCode(code), staffId: data as string };
}

/**
 * Starts (or restarts) PIN setup for an existing person: ends any current PIN and returns a fresh one-time code.
 * `newEmployeeRef` is only needed when the person has no Employee ID yet.
 */
export async function issueSetupCodeFor(supabase: SupabaseClient, orgId: string, staffId: string, newEmployeeRef?: string): Promise<Result> {
  let ref = newEmployeeRef ? normaliseEmployeeRef(newEmployeeRef) : "";
  if (newEmployeeRef && !ref) return { ok: false, error: "Invalid Employee ID" };
  if (!ref) {
    const { data: s } = await supabase.from("staff").select("person_id").eq("id", staffId).maybeSingle();
    const { data: p } = s ? await supabase.from("people").select("employee_ref").eq("id", s.person_id).maybeSingle() : { data: null };
    ref = p?.employee_ref ? normaliseEmployeeRef(p.employee_ref) : "";
    if (!ref) return { ok: false, error: "This person needs an Employee ID first" };
  }
  const code = generateSetupCode();
  const { error } = await supabase.rpc("issue_setup_code", {
    p_staff_id: staffId, p_employee_ref: newEmployeeRef ? newEmployeeRef.trim() : null,
    p_setup_hash: hashSetupCode(serverEnv().PIN_PEPPER, orgId, ref, code),
  });
  if (error) return { ok: false, error: error.message ?? "Could not create a setup code." };
  return { ok: true, code: formatSetupCode(code) };
}

/** Bulk create from a validated spreadsheet. Setup codes are generated and hashed here, with the server-only pepper. */
export function bulkCreateStaff(rows: ImportRow[], orgId: string, facilityId: string, rpc: BulkRpc) {
  return runBulkImport({ rows, orgId, facilityId, pepper: serverEnv().PIN_PEPPER, rpc });
}

/** Hash of a badge number for storage, computed with the server-only pepper (the number itself is never stored). */
export const badgeHashFor = (orgId: string, badge: string): string => hashBadge(serverEnv().PIN_PEPPER, orgId, badge);

/** Hash of a one-time setup code for storage, computed with the server-only pepper. Used for guest staff. */
export const setupHashFor = (orgId: string, employeeRef: string, code: string): string => hashSetupCode(serverEnv().PIN_PEPPER, orgId, employeeRef, code);
