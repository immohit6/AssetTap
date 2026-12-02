import type { ImportIssue, ImportRow } from "@/lib/staff-import";

export type ImportState =
  | { stage: "idle"; error?: string }
  | { stage: "preview"; rows: (ImportRow & { exists: boolean })[]; issues: ImportIssue[]; issueCount: number; newCount: number; fileName: string }
  | { stage: "done"; created: { employeeId: string; name: string; pin: string }[]; skipped: ImportRow[]; failed: ImportRow[]; error?: string };
