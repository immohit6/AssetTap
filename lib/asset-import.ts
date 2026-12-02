/**
 * Equipment spreadsheet import: parsing and validation only (pure, no I/O). Columns are found by header names; any
 * problem blocks the whole import so nobody ends up with half a list. Uses the same cell reader as the staff import.
 */
import type { Cell } from "@/lib/staff-import";

export const MAX_ASSET_ROWS = 500;
export const MAX_ASSET_ISSUES_SHOWN = 25;

export interface AssetRow { name: string; category: string }
export interface AssetIssue { line: number; message: string }
export interface ParsedAssets { rows: AssetRow[]; issues: AssetIssue[]; issueCount: number }

const norm = (v: Cell) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const NAME_HEADERS = new Set(["name", "itemname", "assetname", "equipmentname", "item", "asset", "equipment", "device", "devicename"]);
const CATEGORY_HEADERS = new Set(["category", "type", "assettype", "itemtype", "group", "kind"]);
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
/** Spreadsheet programs treat a leading = or @ as a formula. Refused so a name can never become one when exported. */
const FORMULA_START = /^[=@]/;

function text(v: Cell): { text: string; problem?: string } {
  if (v === null || v === undefined) return { text: "" };
  if (v instanceof Date) return { text: "", problem: "looks like a date, not text" };
  return { text: String(v).trim() };
}

export function parseAssetRows(grid: Cell[][]): ParsedAssets {
  const issues: AssetIssue[] = [];
  const fail = (line: number, message: string) => issues.push({ line, message });
  const result = (rows: AssetRow[]): ParsedAssets => ({ rows: issues.length ? [] : rows, issues: issues.slice(0, MAX_ASSET_ISSUES_SHOWN), issueCount: issues.length });

  const isBlank = (r: Cell[]) => r.every((c) => String(c ?? "").trim() === "");
  const headerIndex = grid.findIndex((r) => Array.isArray(r) && !isBlank(r));
  if (headerIndex < 0) { fail(1, "The file is empty."); return result([]); }
  const header = grid[headerIndex]!.map(norm);
  const nameCol = header.findIndex((h) => NAME_HEADERS.has(h));
  const catCol = header.findIndex((h) => CATEGORY_HEADERS.has(h));
  if (nameCol < 0) {
    fail(headerIndex + 1, "Couldn't find the columns. The first row must have a column called \"Name\" (and optionally one called \"Category\").");
    return result([]);
  }
  const body = grid.slice(headerIndex + 1).filter((r) => Array.isArray(r));
  while (body.length && isBlank(body[body.length - 1]!)) body.pop();
  if (body.length === 0) { fail(headerIndex + 2, "There are no items under the header row."); return result([]); }
  if (body.length > MAX_ASSET_ROWS) { fail(headerIndex + 2, `Too many rows: ${body.length}. Import up to ${MAX_ASSET_ROWS} items at a time.`); return result([]); }

  const rows: AssetRow[] = [];
  const seen = new Map<string, number>();
  body.forEach((r, i) => {
    const line = headerIndex + 2 + i;
    if (isBlank(r)) return;
    const n = text(r[nameCol]);
    const c = catCol >= 0 ? text(r[catCol]) : { text: "" };
    const problem = n.problem ?? c.problem;
    if (problem) return fail(line, `Row ${line}: ${problem}.`);
    const name = n.text.replace(/\s+/g, " ");
    const category = c.text.replace(/\s+/g, " ");
    if (!name) return fail(line, `Row ${line}: the name is empty.`);
    if (name.length > 120) return fail(line, `Row ${line}: the name is longer than 120 characters.`);
    if (category.length > 60) return fail(line, `Row ${line}: the category is longer than 60 characters.`);
    if (CONTROL_CHARS.test(name) || CONTROL_CHARS.test(category)) return fail(line, `Row ${line}: contains hidden characters.`);
    if (FORMULA_START.test(name) || FORMULA_START.test(category)) return fail(line, `Row ${line}: a name or category cannot start with = or @.`);
    const key = `${name.toLowerCase()}|${category.toLowerCase()}`;
    const first = seen.get(key);
    if (first !== undefined) return fail(line, `Row ${line}: "${name.slice(0, 40)}" is already listed on row ${first} (same name and category).`);
    seen.set(key, line);
    rows.push({ name, category });
  });
  return result(rows);
}

/** Re-validates rows that came back from the browser. The browser is never trusted: same rules, same limits. */
export function revalidateAssetRows(raw: unknown): ParsedAssets {
  if (!Array.isArray(raw)) return { rows: [], issues: [{ line: 0, message: "Invalid import data." }], issueCount: 1 };
  const grid: Cell[][] = [["Name", "Category"], ...raw.map((r) => {
    const o = (r ?? {}) as { name?: unknown; category?: unknown };
    return [typeof o.name === "string" ? o.name : "", typeof o.category === "string" ? o.category : ""] as Cell[];
  })];
  return parseAssetRows(grid);
}
