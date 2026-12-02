import { generateUniquePins, hashCredential } from "@/lib/pin";
import type { ImportRow } from "@/lib/staff-import";

/** How the imported people will sign in: by typing their Employee ID, or with a random 6-digit PIN. */
export type ImportMode = "employee_id" | "random_pin";

export interface BulkResult {
  mode: ImportMode;
  created: { employeeId: string; name: string; pin: string | null }[];
  skipped: ImportRow[];
  /** Employee ID mode only: the ID is already someone else's sign-in (for example it equals their PIN). */
  conflicts: ImportRow[];
  failed: ImportRow[];
  error?: string;
}
export type BulkRpcData = { created: { employee_ref: string }[]; skipped_existing: string[]; retry_pin: string[] };
export type BulkRpc = (rows: { employee_ref: string; display_name: string; pin_hash: string }[]) =>
  Promise<{ data: BulkRpcData | null; error: { message?: string } | null }>;

/**
 * Creates people in as few database calls as possible. The database only ever receives hashes.
 *  - "employee_id": the sign-in IS the Employee ID (hashed, case-insensitive). No PIN exists to hand out.
 *  - "random_pin": each person gets a random 6-digit PIN, redrawn on collision (up to 6 rounds); PINs exist only
 *    in the returned value.
 * Re-running is safe: existing Employee IDs are skipped.
 */
export async function runBulkImport(input: { rows: ImportRow[]; facilityId: string; pepper: string; rpc: BulkRpc; mode?: ImportMode }): Promise<BulkResult> {
  const mode = input.mode ?? "random_pin";
  const byRef = new Map(input.rows.map((r) => [r.employeeId, r]));
  const out: BulkResult = { mode, created: [], skipped: [], conflicts: [], failed: [] };
  let remaining = input.rows;

  for (let round = 0; round < (mode === "employee_id" ? 1 : 6) && remaining.length > 0; round++) {
    const secret = new Map<string, string>(mode === "employee_id"
      ? remaining.map((r) => [r.employeeId, r.employeeId])
      : (() => { const pins = generateUniquePins(remaining.length); return remaining.map((r, i) => [r.employeeId, pins[i]!] as [string, string]); })());
    const { data, error } = await input.rpc(remaining.map((r) => ({
      employee_ref: r.employeeId, display_name: r.name, pin_hash: hashCredential(input.pepper, input.facilityId, secret.get(r.employeeId)!),
    })));
    if (error || !data) {
      out.error = error?.message ?? "The import could not be saved.";
      out.failed = remaining;
      return out;
    }
    for (const c of data.created) {
      const row = byRef.get(c.employee_ref);
      if (row) out.created.push({ employeeId: row.employeeId, name: row.name, pin: mode === "random_pin" ? secret.get(row.employeeId)! : null });
    }
    for (const ref of data.skipped_existing) { const row = byRef.get(ref); if (row) out.skipped.push(row); }
    const retry = new Set(data.retry_pin);
    remaining = remaining.filter((r) => retry.has(r.employeeId));
  }
  if (mode === "employee_id") { out.conflicts = remaining; remaining = []; }
  out.failed = remaining;
  return out;
}
