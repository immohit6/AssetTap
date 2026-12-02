import { formatSetupCode, generateSetupCode, hashSetupCode } from "@/lib/pin";
import type { ImportRow } from "@/lib/staff-import";

export interface BulkResult {
  /** Each new person with the one-time setup code to hand over. The code exists only in this value. */
  created: { employeeId: string; name: string; code: string }[];
  /** Employee IDs that already exist in the organisation, left exactly as they were. */
  skipped: ImportRow[];
  failed: ImportRow[];
  error?: string;
}
export type BulkRpcData = { created: { employee_ref: string; id: string }[]; skipped_existing: string[] };
export type BulkRpc = (rows: { employee_ref: string; display_name: string; setup_hash: string }[]) =>
  Promise<{ data: BulkRpcData | null; error: { message?: string } | null }>;

/**
 * Creates people in one database call. The database only ever receives hashes of the setup codes; the codes are
 * returned so the manager can hand them out once. Nobody can sign in until they have set their own PIN with their code.
 * Re-running is safe: existing Employee IDs are skipped.
 */
export async function runBulkImport(input: { rows: ImportRow[]; orgId: string; facilityId: string; pepper: string; rpc: BulkRpc }): Promise<BulkResult> {
  const out: BulkResult = { created: [], skipped: [], failed: [] };
  const byRef = new Map(input.rows.map((r) => [r.employeeId, r]));
  const codes = new Map(input.rows.map((r) => [r.employeeId, generateSetupCode()]));
  const { data, error } = await input.rpc(input.rows.map((r) => ({
    employee_ref: r.employeeId, display_name: r.name, setup_hash: hashSetupCode(input.pepper, input.orgId, r.employeeId, codes.get(r.employeeId)!),
  })));
  if (error || !data) {
    out.error = error?.message ?? "The import could not be saved.";
    out.failed = input.rows;
    return out;
  }
  for (const c of data.created) {
    const row = byRef.get(c.employee_ref);
    if (row) out.created.push({ employeeId: row.employeeId, name: row.name, code: formatSetupCode(codes.get(row.employeeId)!) });
  }
  for (const ref of data.skipped_existing) { const row = byRef.get(ref); if (row) out.skipped.push(row); }
  return out;
}
