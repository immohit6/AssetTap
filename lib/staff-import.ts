/**
 * Staff spreadsheet import: parsing and validation only (pure, no I/O, safe to run anywhere).
 * Columns are found by their header names; nothing is guessed. Any problem blocks the whole import so a
 * manager never ends up with a half-imported roster.
 */
export const MAX_IMPORT_ROWS = 500;
export const MAX_ISSUES_SHOWN = 25;

/** `designation` is optional: a professional designation (for example "Registered Nurse (RN)" or "PCA") used for phone allocation. */
export interface ImportRow { employeeId: string; name: string; designation?: string }
export interface ImportIssue { line: number; message: string }
export interface ParsedImport { rows: ImportRow[]; issues: ImportIssue[]; issueCount: number; warnings: string[] }

export type Cell = string | number | boolean | Date | null | undefined;

const ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._/#-]{0,39}$/;          // no spaces: what staff type must match exactly
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const norm = (v: Cell) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const ID_HEADERS = new Set(["employeeid", "employeenumber", "employeeno", "employeecode", "empid", "empno", "staffid",
  "staffnumber", "staffno", "staffcode", "payrollid", "payrollnumber", "payrollno", "payrollcode", "employeeref", "id"]);
const NAME_HEADERS = new Set(["name", "fullname", "employeename", "staffname", "displayname"]);
const DESIGNATION_HEADERS = new Set(["designation", "professionaldesignation", "jobrole", "role", "position", "jobtitle"]);
const FIRST_HEADERS = new Set(["firstname", "givenname", "givennames"]);
const LAST_HEADERS = new Set(["lastname", "surname", "familyname"]);

function cellToText(v: Cell): { text: string; problem?: string } {
  if (v === null || v === undefined) return { text: "" };
  if (v instanceof Date) return { text: "", problem: "looks like a date, not text" };
  if (typeof v === "number") return { text: Number.isInteger(v) ? String(v) : String(v) };
  return { text: String(v).trim() };
}

/** Minimal RFC 4180 reader (quotes, escaped quotes, CRLF, BOM). Delimiter is detected from the header line. */
export function parseDelimited(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts: [string, number][] = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length - 1]);
  const delimiter = counts.sort((a, b) => b[1] - a[1])[0]![1] > 0 ? counts[0]![0] : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delimiter) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

export interface ParseOptions { minIdLength?: number }

export function parseStaffRows(grid: Cell[][], options: ParseOptions = {}): ParsedImport {
  const issues: ImportIssue[] = [];
  const fail = (line: number, message: string) => issues.push({ line, message });
  const warnings: string[] = [];
  const result = (rows: ImportRow[]): ParsedImport => ({
    rows: issues.length ? [] : rows,
    issues: issues.slice(0, MAX_ISSUES_SHOWN),
    issueCount: issues.length,
    warnings,
  });

  const isBlank = (r: Cell[]) => r.every((c) => String(c ?? "").trim() === "");
  const headerIndex = grid.findIndex((r) => !isBlank(r));
  if (headerIndex < 0) { fail(1, "The file is empty."); return result([]); }

  const header = grid[headerIndex]!.map(norm);
  const idCol = header.findIndex((h) => ID_HEADERS.has(h));
  let nameCol = header.findIndex((h) => NAME_HEADERS.has(h));
  const firstCol = header.findIndex((h) => FIRST_HEADERS.has(h));
  const lastCol = header.findIndex((h) => LAST_HEADERS.has(h));
  const splitName = nameCol < 0 && firstCol >= 0 && lastCol >= 0;
  if (idCol < 0 || (nameCol < 0 && !splitName)) {
    fail(headerIndex + 1, "Couldn't find the columns. The first row must have a column called \"Employee ID\" and a column called \"Name\" (or \"First name\" and \"Last name\").");
    return result([]);
  }
  if (nameCol < 0) nameCol = firstCol;
  const desCol = header.findIndex((h) => DESIGNATION_HEADERS.has(h));

  const body = grid.slice(headerIndex + 1);
  while (body.length && isBlank(body[body.length - 1]!)) body.pop();
  if (body.length === 0) { fail(headerIndex + 2, "There are no people under the header row."); return result([]); }
  if (body.length > MAX_IMPORT_ROWS) {
    fail(headerIndex + 2, `Too many rows: ${body.length}. Import up to ${MAX_IMPORT_ROWS} people at a time.`);
    return result([]);
  }

  const rows: ImportRow[] = [];
  const seen = new Map<string, number>();
  let numericIds = 0;
  body.forEach((r, i) => {
    const line = headerIndex + 2 + i;
    if (isBlank(r)) return;
    const id = cellToText(r[idCol]);
    if (typeof r[idCol] === "number") numericIds++;
    const nameParts = splitName ? [cellToText(r[firstCol]), cellToText(r[lastCol])] : [cellToText(r[nameCol])];
    const problem = id.problem ?? nameParts.find((p) => p.problem)?.problem;
    if (problem) return fail(line, `Row ${line}: ${problem}.`);

    const employeeId = id.text;
    const name = nameParts.map((p) => p.text).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    if (!employeeId) return fail(line, `Row ${line}: the Employee ID is empty.`);
    if (!ID_REGEX.test(employeeId)) return fail(line, `Row ${line}: the Employee ID "${employeeId.slice(0, 40)}" has unusual characters, a space, or is longer than 40. Use letters, numbers and . _ / # - (no spaces).`);
    if (options.minIdLength && employeeId.length < options.minIdLength) {
      return fail(line, `Row ${line}: the Employee ID "${employeeId}" is too short to use as a sign-in (at least ${options.minIdLength} characters). Use random PINs for this file instead.`);
    }
    if (!name) return fail(line, `Row ${line}: the name is empty.`);
    if (name.length > 80) return fail(line, `Row ${line}: the name is longer than 80 characters.`);
    if (CONTROL_CHARS.test(name)) return fail(line, `Row ${line}: the name contains hidden characters.`);

    const key = employeeId.toLowerCase();
    const firstSeen = seen.get(key);
    if (firstSeen !== undefined) return fail(line, `Row ${line}: Employee ID ${employeeId} is already used on row ${firstSeen}.`);
    seen.set(key, line);
    if (desCol >= 0) {
      const d = cellToText(r[desCol]);
      if (d.problem) return fail(line, `Row ${line}: ${d.problem}.`);
      const designation = d.text.replace(/\s+/g, " ").trim();
      if (designation.length > 80) return fail(line, `Row ${line}: the designation is longer than 80 characters.`);
      if (CONTROL_CHARS.test(designation)) return fail(line, `Row ${line}: the designation contains hidden characters.`);
      rows.push(designation ? { employeeId, name, designation } : { employeeId, name });
      return;
    }
    rows.push({ employeeId, name });
  });
  if (numericIds > 0) {
    warnings.push(
      `${numericIds} Employee ${numericIds === 1 ? "ID is" : "IDs are"} stored as ${numericIds === 1 ? "a number" : "numbers"} in the spreadsheet. Excel drops leading zeros from numbers, so an ID like 00123 arrives as 123. If any of your IDs start with 0, format the Employee ID column as Text in Excel and upload again.`,
    );
  }
  return result(rows);
}

/** Re-validates rows that came back from the browser. The browser is never trusted: same rules, same limits. */
export function revalidateRows(raw: unknown, options: ParseOptions = {}): ParsedImport {
  if (!Array.isArray(raw)) return { rows: [], issues: [{ line: 0, message: "Invalid import data." }], issueCount: 1, warnings: [] };
  const grid: Cell[][] = [["Employee ID", "Name", "Designation"], ...raw.map((r) => {
    const o = (r ?? {}) as { employeeId?: unknown; name?: unknown; designation?: unknown };
    return [typeof o.employeeId === "string" ? o.employeeId : "", typeof o.name === "string" ? o.name : "", typeof o.designation === "string" ? o.designation : ""] as Cell[];
  })];
  return parseStaffRows(grid, options);
}
