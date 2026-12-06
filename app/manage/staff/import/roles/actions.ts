"use server";
import { revalidatePath } from "next/cache";
import { getManagerContext } from "@/lib/auth";
import { logServerError } from "@/lib/log";
import { dockError } from "@/lib/dock";
import { parseRoleRows, type RoleImportRow } from "@/lib/staff-roles-import";
import { ImportFileError, readStaffFile } from "@/lib/staff-import-file";

export type PreviewRow = { employee_ref: string | null; status: string; issues: string[]; current_roles: string | null };
export type RoleImportState =
  | { stage: "idle"; error?: string }
  | { stage: "preview"; rows: RoleImportRow[]; result: PreviewRow[]; ok: number; needsAttention: number; fileName: string; fileIssues: string[] }
  | { stage: "done"; set: string[]; notChanged: { employee_ref: string; status: string }[]; createFirst: string[] };

/** Step 1: read the file and ask the database what would happen. Nothing is saved. */
export async function previewRolesAction(_p: RoleImportState, formData: FormData): Promise<RoleImportState> {
  const { supabase, facility, can } = await getManagerContext();
  if (!can("manage_allocation")) return { stage: "idle", error: "You don't have access to change roles." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { stage: "idle", error: "Choose a file first." };
  try {
    const parsed = parseRoleRows(await readStaffFile(file));
    if (parsed.issues.length > 0) return { stage: "idle", error: parsed.issues[0]!.message };
    const { data, error } = await supabase.rpc("dock_staff_import_preview", { p_facility: facility.id, p_rows: parsed.rows as never });
    if (error || !data) return { stage: "idle", error: dockError(error?.message) };
    const d = data as unknown as { rows: PreviewRow[]; ok: number; needs_attention: number };
    const other = parsed.facilityNames.filter((n) => n.toLowerCase() !== facility.name.toLowerCase());
    return { stage: "preview", rows: parsed.rows, result: d.rows, ok: d.ok, needsAttention: d.needs_attention, fileName: file.name.slice(0, 120),
      fileIssues: other.length > 0 ? [`The file names other facilities (${other.slice(0, 3).join(", ")}). Only people at ${facility.name} can be changed here: switch facility to import for the others.`] : [] };
  } catch (e) {
    if (e instanceof ImportFileError) return { stage: "idle", error: e.message };
    logServerError("role_import_preview_failed", e);
    return { stage: "idle", error: "We couldn't read that file. Try saving it as .xlsx or .csv and uploading again." };
  }
}

/** Step 2: apply. The rows come back from the browser, so the database re-checks every one from scratch. Existing designations are never replaced. */
export async function applyRolesAction(_p: RoleImportState, formData: FormData): Promise<RoleImportState> {
  const { supabase, facility, can } = await getManagerContext();
  if (!can("manage_allocation")) return { stage: "idle", error: "You don't have access to change roles." };
  let raw: unknown;
  try { raw = JSON.parse(String(formData.get("rows") ?? "[]")); } catch { return { stage: "idle", error: "Something went wrong. Please upload the file again." }; }
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 500) return { stage: "idle", error: "Please upload the file again." };
  const rows = raw.map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    return { employee_ref: String(o.employee_ref ?? "").slice(0, 60), display_name: String(o.display_name ?? "").slice(0, 120), designation: String(o.designation ?? "").slice(0, 80),
             category: String(o.category ?? "").slice(0, 30), acting_role: String(o.acting_role ?? "").slice(0, 80), acting_until: String(o.acting_until ?? "").slice(0, 30) };
  });
  const { data, error } = await supabase.rpc("dock_staff_import_apply_roles", { p_facility: facility.id, p_rows: rows as never });
  if (error || !data) { logServerError("role_import_apply_failed", error); return { stage: "idle", error: dockError(error?.message) }; }
  const d = data as unknown as { roles_set: string[]; not_changed: { employee_ref: string; status: string }[]; create_first: string[] };
  revalidatePath("/manage/equipment"); revalidatePath("/manage/readiness"); revalidatePath("/manage/equipment/hardware");
  return { stage: "done", set: d.roles_set, notChanged: d.not_changed, createFirst: d.create_first };
}
