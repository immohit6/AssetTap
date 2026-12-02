import type { ImportMode } from "@/lib/bulk-staff";
import type { ImportIssue, ImportRow } from "@/lib/staff-import";

export type ImportState =
  | { stage: "idle"; error?: string }
  | { stage: "preview"; mode: ImportMode; rows: (ImportRow & { exists: boolean })[]; issues: ImportIssue[]; issueCount: number; warnings: string[]; newCount: number; fileName: string }
  | { stage: "done"; mode: ImportMode; created: { employeeId: string; name: string; pin: string | null }[]; skipped: ImportRow[]; conflicts: ImportRow[]; failed: ImportRow[]; error?: string };
