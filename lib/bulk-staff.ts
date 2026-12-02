import { generateUniquePins, hashPin } from "@/lib/pin";
import type { ImportRow } from "@/lib/staff-import";

export interface BulkResult { created: { employeeId: string; name: string; pin: string }[]; skipped: ImportRow[]; failed: ImportRow[]; error?: string }
type RpcOut = { created: { employee_ref: string }[]; skipped_existing: string[]; retry_pin: string[] };
export type BulkRpc = (rows: { employee_ref: string; display_name: string; pin_hash: string }[]) =>
  Promise<{ data: RpcOut | null; error: { message?: string } | null }>;

/**
 * Creates people with random PINs, in as few database calls as possible. A random PIN that happens to collide
 * with someone else's is redrawn (up to 6 rounds). Re-running is safe: existing Employee IDs are skipped.
 * PINs exist only in the returned value; the database receives hashes.
 */
export async function runBulkImport(input: { rows: ImportRow[]; facilityId: string; pepper: string; rpc: BulkRpc }): Promise<BulkResult> {
  const byRef = new Map(input.rows.map((r) => [r.employeeId, r]));
  const out: BulkResult = { created: [], skipped: [], failed: [] };
  let remaining = input.rows;

  for (let round = 0; round < 6 && remaining.length > 0; round++) {
    const pins = generateUniquePins(remaining.length);
    const pinByRef = new Map(remaining.map((r, i) => [r.employeeId, pins[i]!]));
    const { data, error } = await input.rpc(remaining.map((r) => ({
      employee_ref: r.employeeId, display_name: r.name, pin_hash: hashPin(input.pepper, input.facilityId, pinByRef.get(r.employeeId)!),
    })));
    if (error || !data) {
      out.error = error?.message ?? "The import could not be saved.";
      out.failed = remaining;
      return out;
    }
    for (const c of data.created) {
      const row = byRef.get(c.employee_ref);
      if (row) out.created.push({ employeeId: row.employeeId, name: row.name, pin: pinByRef.get(row.employeeId)! });
    }
    for (const ref of data.skipped_existing) { const row = byRef.get(ref); if (row) out.skipped.push(row); }
    const retry = new Set(data.retry_pin);
    remaining = remaining.filter((r) => retry.has(r.employeeId));
  }
  out.failed = remaining;
  return out;
}
