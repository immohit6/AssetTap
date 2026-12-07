import type { ImportIssue, ImportRow } from "@/lib/staff-import";

export type ImportState =
  | { stage: "idle"; error?: string }
  | { stage: "preview"; rows: (ImportRow & { exists: boolean })[]; issues: ImportIssue[]; issueCount: number; warnings: string[]; newCount: number; fileName: string }
  | { stage: "done"; created: { employeeId: string; name: string; code: string }[]; skipped: ImportRow[]; failed: ImportRow[]; error?: string;
      designations?: DesignationResult };

/** What happened to the Designation column: set for people with no designation yet; never replaces an existing one. */
export interface DesignationResult { set: number; notChanged: { employee_ref: string; status: string }[]; noPermission?: boolean; error?: string }
