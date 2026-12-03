"use server";
import { revalidatePath } from "next/cache";
import { friendlyDbError, getManagerContext } from "@/lib/auth";
import { parseAssetRows, revalidateAssetRows, type AssetIssue, type AssetRow } from "@/lib/asset-import";
import { logServerError } from "@/lib/log";
import { ImportFileError, readSheetFile } from "@/lib/staff-import-file";

export type AssetImportState =
  | { stage: "idle"; error?: string }
  | { stage: "preview"; rows: (AssetRow & { exists: boolean })[]; issues: AssetIssue[]; issueCount: number; newCount: number; fileName: string }
  | { stage: "done"; created: number; skipped: number; error?: string };

/** Step 1: read the file and show what would happen. Nothing is saved. */
export async function previewAssetImportAction(_prev: AssetImportState, formData: FormData): Promise<AssetImportState> {
  const { supabase, facility } = await getManagerContext();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { stage: "idle", error: "Choose a file first." };
  try {
    const parsed = parseAssetRows(await readSheetFile(file));
    const { data } = await supabase.from("assets").select("name, category, status").eq("facility_id", facility.id).neq("status", "retired").range(0, 9999);
    const existing = new Set((data ?? []).map((a) => `${String(a.name).toLowerCase()}|${String(a.category).toLowerCase()}`));
    const rows = parsed.rows.map((r) => ({ ...r, exists: existing.has(`${r.name.toLowerCase()}|${r.category.toLowerCase()}`) }));
    return { stage: "preview", rows, issues: parsed.issues, issueCount: parsed.issueCount, newCount: rows.filter((r) => !r.exists).length, fileName: file.name.slice(0, 120) };
  } catch (e) {
    if (e instanceof ImportFileError) return { stage: "idle", error: e.message };
    logServerError("asset_import_preview_failed", e);
    return { stage: "idle", error: "We couldn't read that file. Try saving it as .xlsx or .csv and uploading again." };
  }
}

/** Step 2: create the items. The rows come back from the browser, so they are validated again from scratch. */
export async function commitAssetImportAction(_prev: AssetImportState, formData: FormData): Promise<AssetImportState> {
  const { supabase, facility } = await getManagerContext();
  let raw: unknown;
  try { raw = JSON.parse(String(formData.get("rows") ?? "[]")); } catch { return { stage: "idle", error: "Something went wrong. Please upload the file again." }; }
  const parsed = revalidateAssetRows(raw);
  if (parsed.issueCount > 0 || parsed.rows.length === 0) return { stage: "idle", error: "That list isn't valid any more. Please upload the file again." };
  const { data, error } = await supabase.rpc("create_assets_bulk", { p_facility_id: facility.id, p_rows: parsed.rows });
  if (error) {
    logServerError("asset_import_failed", error);
    return { stage: "idle", error: friendlyDbError(error.message) };
  }
  revalidatePath("/manage", "layout");
  const r = data as { created: number; skipped: number };
  return { stage: "done", created: r.created, skipped: r.skipped };
}
