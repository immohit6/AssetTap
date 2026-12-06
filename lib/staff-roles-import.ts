/**
 * Staff role import: reads the extended spreadsheet (Employee ID, Name, Professional designation, Employment category,
 * Operational role, Acting until, Facility). Pure parsing only. The database is the authority on which roles exist and on
 * what may be changed (preview and apply), so this file never decides permissions.
 */
import { toCsv } from "@/lib/csv";
import type { Cell } from "@/lib/staff-import";

export const ROLE_IMPORT_HEADERS = ["Employee ID", "Name", "Professional designation", "Employment category", "Operational role", "Acting until", "Facility"];
export const ROLE_TEMPLATE_ROWS: string[][] = [
  ["1001", "Alex Example", "PCA", "permanent", "", "", "Main House"],
  ["1002", "Sam Sample", "RN", "permanent", "Team Leader", "2026-12-31", "Main House"],
  ["1003", "Jo Sample", "EN", "permanent", "", "", "Main House"],
];
export const roleTemplateCsv = () => "﻿" + toCsv(ROLE_IMPORT_HEADERS, ROLE_TEMPLATE_ROWS);

export interface RoleImportRow { employee_ref: string; display_name: string; designation: string; category: string; acting_role: string; acting_until: string }
export interface RoleImportIssue { line: number; message: string }
export interface ParsedRoleImport { rows: RoleImportRow[]; issues: RoleImportIssue[]; facilityNames: string[] }

const norm = (v: Cell) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const text = (v: Cell) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim());
const COLS: Record<keyof RoleImportRow | "facility", string[]> = {
  employee_ref: ["employeeid", "employeenumber", "employeeno", "staffid", "id"],
  display_name: ["name", "fullname", "staffname"],
  designation: ["professionaldesignation", "designation", "profession", "role"],
  category: ["employmentcategory", "category", "employmenttype"],
  acting_role: ["operationalrole", "actingrole", "responsibility"],
  acting_until: ["actinguntil", "actingend", "actingexpires", "until"],
  facility: ["facility", "site", "location"],
};

/** Missing, unknown and duplicate data are not decided here: they are reported by the database preview. Only structural problems stop the parse. */
export function parseRoleRows(grid: Cell[][], max = 500): ParsedRoleImport {
  const issues: RoleImportIssue[] = [];
  const blank = (r: Cell[]) => r.every((c) => text(c) === "");
  const h = grid.findIndex((r) => !blank(r));
  if (h < 0) return { rows: [], issues: [{ line: 1, message: "The file is empty." }], facilityNames: [] };
  const header = grid[h]!.map(norm);
  const idx = (k: keyof typeof COLS) => header.findIndex((x) => COLS[k].includes(x));
  const c = Object.fromEntries((Object.keys(COLS) as (keyof typeof COLS)[]).map((k) => [k, idx(k)])) as Record<keyof typeof COLS, number>;
  if (c.employee_ref < 0 || c.display_name < 0 || c.designation < 0) {
    return { rows: [], issues: [{ line: h + 1, message: 'The first row must include "Employee ID", "Name" and "Professional designation". Download the template to see the layout.' }], facilityNames: [] };
  }
  const body = grid.slice(h + 1).filter((r) => !blank(r));
  if (body.length === 0) return { rows: [], issues: [{ line: h + 2, message: "There are no people under the header row." }], facilityNames: [] };
  if (body.length > max) return { rows: [], issues: [{ line: h + 2, message: `Too many rows: ${body.length}. Import up to ${max} people at a time.` }], facilityNames: [] };
  const names = new Set<string>();
  const rows = body.map((r) => {
    const get = (k: keyof typeof COLS) => (c[k] >= 0 ? text(r[c[k]]) : "");
    if (get("facility")) names.add(get("facility"));
    return { employee_ref: get("employee_ref"), display_name: get("display_name").replace(/\s+/g, " "), designation: get("designation"), category: get("category"), acting_role: get("acting_role"), acting_until: get("acting_until") };
  });
  return { rows, issues, facilityNames: [...names] };
}
