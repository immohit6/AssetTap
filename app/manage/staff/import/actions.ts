"use server";
import { revalidatePath } from "next/cache";
import { friendlyDbError, getManagerContext } from "@/lib/auth";
import type { BulkRpc, BulkRpcData, ImportMode } from "@/lib/bulk-staff";
import type { ImportState } from "@/lib/import-state";
import { logServerError } from "@/lib/log";
import { bulkCreateStaff } from "@/lib/staff-service";
import { parseStaffRows, revalidateRows, type ParseOptions } from "@/lib/staff-import";
import { MIN_ID_SIGNIN_LENGTH } from "@/lib/pin-format";
import { ImportFileError, readStaffFile } from "@/lib/staff-import-file";

const modeOf = (v: FormDataEntryValue | null): ImportMode => (v === "random_pin" ? "random_pin" : "employee_id");
const optionsFor = (mode: ImportMode): ParseOptions => (mode === "employee_id" ? { minIdLength: MIN_ID_SIGNIN_LENGTH } : {});

/** Step 1: read the file and show what would happen. Nothing is saved. */
export async function previewImportAction(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const { supabase, facility } = await getManagerContext();
  const file = formData.get("file");
  const mode = modeOf(formData.get("mode"));
  if (!(file instanceof File) || file.size === 0) return { stage: "idle", error: "Choose a file first." };
  try {
    const grid = await readStaffFile(file);
    const parsed = parseStaffRows(grid, optionsFor(mode));
    const { data } = await supabase.from("staff").select("employee_ref").eq("facility_id", facility.id).not("employee_ref", "is", null).range(0, 4999);
    const existing = new Set((data ?? []).map((r) => String(r.employee_ref).toLowerCase()));
    const rows = parsed.rows.map((r) => ({ ...r, exists: existing.has(r.employeeId.toLowerCase()) }));
    return { stage: "preview", mode, rows, issues: parsed.issues, issueCount: parsed.issueCount, warnings: parsed.warnings, newCount: rows.filter((r) => !r.exists).length, fileName: file.name.slice(0, 120) };
  } catch (e) {
    if (e instanceof ImportFileError) return { stage: "idle", error: e.message };
    logServerError("staff_import_preview_failed", e);
    return { stage: "idle", error: "We couldn't read that file. Try saving it as .xlsx or .csv and uploading again." };
  }
}

/** Step 2: create the people. The rows come back from the browser, so they are validated again from scratch. */
export async function commitImportAction(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const { supabase, facility } = await getManagerContext();
  let raw: unknown;
  try { raw = JSON.parse(String(formData.get("rows") ?? "[]")); } catch { return { stage: "idle", error: "Something went wrong. Please upload the file again." }; }
  const mode = modeOf(formData.get("mode"));
  const parsed = revalidateRows(raw, optionsFor(mode));
  if (parsed.issueCount > 0 || parsed.rows.length === 0) return { stage: "idle", error: "That list isn't valid any more. Please upload the file again." };

  const rpc: BulkRpc = async (rows) => {
    const { data, error } = await supabase.rpc("create_staff_bulk", { p_facility_id: facility.id, p_rows: rows });
    if (error) logServerError("staff_import_failed", error);
    return { data: data as BulkRpcData | null, error: error ? { message: friendlyDbError(error.message) } : null };
  };
  const result = await bulkCreateStaff(parsed.rows, facility.id, rpc, mode);
  revalidatePath("/manage/staff");
  return { stage: "done", mode, created: result.created, skipped: result.skipped, conflicts: result.conflicts, failed: result.failed, error: result.error };
}
