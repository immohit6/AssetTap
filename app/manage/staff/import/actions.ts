"use server";
import { revalidatePath } from "next/cache";
import { friendlyDbError, getManagerContext } from "@/lib/auth";
import type { BulkRpc, BulkRpcData } from "@/lib/bulk-staff";
import type { DesignationResult, ImportState } from "@/lib/import-state";
import { logServerError } from "@/lib/log";
import { bulkCreateStaff } from "@/lib/staff-service";
import { parseStaffRows, revalidateRows } from "@/lib/staff-import";
import { ImportFileError, readStaffFile } from "@/lib/staff-import-file";

/** Step 1: read the file and show what would happen. Nothing is saved. */
export async function previewImportAction(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const { supabase, orgId } = await getManagerContext();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { stage: "idle", error: "Choose a file first." };
  try {
    const grid = await readStaffFile(file);
    const parsed = parseStaffRows(grid);
    const { data } = await supabase.from("people").select("employee_ref").eq("org_id", orgId).not("employee_ref", "is", null).range(0, 4999);
    const existing = new Set((data ?? []).map((r) => String(r.employee_ref).toLowerCase()));
    const rows = parsed.rows.map((r) => ({ ...r, exists: existing.has(r.employeeId.toLowerCase()) }));
    return { stage: "preview", rows, issues: parsed.issues, issueCount: parsed.issueCount, warnings: parsed.warnings, newCount: rows.filter((r) => !r.exists).length, fileName: file.name.slice(0, 120) };
  } catch (e) {
    if (e instanceof ImportFileError) return { stage: "idle", error: e.message };
    logServerError("staff_import_preview_failed", e);
    return { stage: "idle", error: "We couldn't read that file. Try saving it as .xlsx or .csv and uploading again." };
  }
}

/** Step 2: create the people. The rows come back from the browser, so they are validated again from scratch. */
export async function commitImportAction(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const { supabase, facility, orgId, can } = await getManagerContext();
  let raw: unknown;
  try { raw = JSON.parse(String(formData.get("rows") ?? "[]")); } catch { return { stage: "idle", error: "Something went wrong. Please upload the file again." }; }
  const parsed = revalidateRows(raw);
  if (parsed.issueCount > 0 || parsed.rows.length === 0) return { stage: "idle", error: "That list isn't valid any more. Please upload the file again." };

  const rpc: BulkRpc = async (rows) => {
    const { data, error } = await supabase.rpc("create_staff_bulk", { p_facility_id: facility.id, p_rows: rows });
    if (error) logServerError("staff_import_failed", error);
    return { data: data as BulkRpcData | null, error: error ? { message: friendlyDbError(error.message) } : null };
  };
  const result = await bulkCreateStaff(parsed.rows, orgId, facility.id, rpc);

  // Designation column: added for people (new or existing) who have none yet. An existing different designation is never replaced.
  let designations: DesignationResult | undefined;
  const withRole = parsed.rows.filter((r) => r.designation);
  if (withRole.length > 0) {
    if (!can("manage_allocation")) designations = { set: 0, notChanged: [], noPermission: true };
    else {
      const rows = withRole.map((r) => ({ employee_ref: r.employeeId, display_name: r.name, designation: r.designation!, category: "permanent", acting_role: "", acting_until: "" }));
      const { data, error } = await supabase.rpc("dock_staff_import_apply_roles", { p_facility: facility.id, p_rows: rows as never });
      if (error || !data) { logServerError("staff_import_designations_failed", error); designations = { set: 0, notChanged: [], error: "The people were added, but their designations could not be saved. Set them on the Equipment allocation page or import the roles file." }; }
      else {
        const d = data as unknown as { roles_set: string[]; not_changed: { employee_ref: string; status: string }[] };
        designations = { set: d.roles_set.length, notChanged: d.not_changed };
        revalidatePath("/manage/equipment");
      }
    }
  }
  revalidatePath("/manage/staff");
  return { stage: "done", created: result.created, skipped: result.skipped, failed: result.failed, error: result.error, designations };
}
