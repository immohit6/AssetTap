import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { MAX_IMPORT_ROWS, parseDelimited, parseStaffRows, revalidateRows } from "@/lib/staff-import";
import { ImportFileError, readStaffFile } from "@/lib/staff-import-file";

const ok = (grid: (string | number | null)[][]) => parseStaffRows(grid);

describe("parseDelimited", () => {
  it("reads quotes, escaped quotes, embedded commas/newlines, CRLF and a BOM", () => {
    expect(parseDelimited('﻿Employee ID,Name\r\n1001,"Smith, Alex"\r\n1002,"Say ""hi""\nthere"\r\n'))
      .toEqual([["Employee ID", "Name"], ["1001", "Smith, Alex"], ["1002", 'Say "hi"\nthere']]);
  });
  it("detects semicolon and tab delimiters from the header line (common in Australian Excel exports)", () => {
    expect(parseDelimited("Employee ID;Name\n1;A B")).toEqual([["Employee ID", "Name"], ["1", "A B"]]);
    expect(parseDelimited("Employee ID\tName\n1\tA B")).toEqual([["Employee ID", "Name"], ["1", "A B"]]);
  });
  it("handles a missing final newline and empty input", () => {
    expect(parseDelimited("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseDelimited("")).toEqual([]);
  });
});

describe("parseStaffRows", () => {
  it("accepts the standard layout and trims/collapses whitespace", () => {
    const r = ok([["Employee ID", "Name"], [" 1001 ", "  Alex   Demo "], [1002, "Sam Sample"]]);
    expect(r.issues).toEqual([]);
    expect(r.rows).toEqual([{ employeeId: "1001", name: "Alex Demo" }, { employeeId: "1002", name: "Sam Sample" }]);
  });
  it.each([["Emp ID", "Full Name"], ["employee number", "employee name"], ["Staff ID", "Name"], ["EMPLOYEE_ID", "NAME"], ["Payroll No", "Staff Name"]])(
    "finds columns by common header names: %s / %s", (idHeader, nameHeader) => {
      expect(ok([[idHeader!, nameHeader!], ["A1", "X Y"]]).rows).toEqual([{ employeeId: "A1", name: "X Y" }]);
    });
  it("works regardless of column order and ignores other columns", () => {
    const r = ok([["Dept", "Name", "Start date", "Employee ID"], ["Care", "Alex Demo", "2020-01-01", "77"]]);
    expect(r.rows).toEqual([{ employeeId: "77", name: "Alex Demo" }]);
  });
  it("joins First name + Last name when there is no single name column", () => {
    expect(ok([["Employee ID", "First name", "Surname"], ["5", "Alex", "Demo"]]).rows).toEqual([{ employeeId: "5", name: "Alex Demo" }]);
  });
  it("skips blank rows and leading blank rows", () => {
    const r = ok([[null, null], ["Employee ID", "Name"], ["1", "A"], ["", ""], ["2", "B"], [null, null]]);
    expect(r.rows.map((x) => x.employeeId)).toEqual(["1", "2"]);
  });
  it("does not guess: missing or unrecognised headers block the import with a clear message", () => {
    const r = ok([["Foo", "Bar"], ["1", "A"]]);
    expect(r.rows).toEqual([]);
    expect(r.issues[0]!.message).toMatch(/Employee ID.*Name/);
    expect(ok([]).issues[0]!.message).toMatch(/empty/);
    expect(ok([["Employee ID", "Name"]]).issues[0]!.message).toMatch(/no people/);
  });
  it("reports every problem row with its row number, and imports nothing if any row is bad", () => {
    const r = ok([["Employee ID", "Name"], ["1", "Good"], ["", "No id"], ["2", ""], ["3", "x".repeat(81)], ["bad|id", "Pipe"], ["4", "Fine"]]);
    expect(r.rows).toEqual([]);
    expect(r.issueCount).toBe(4);
    expect(r.issues.map((i) => i.line)).toEqual([3, 4, 5, 6]);
    expect(r.issues[0]!.message).toMatch(/Row 3.*Employee ID is empty/);
  });
  it("rejects spaces in Employee IDs (what staff type must match exactly)", () => {
    const r = ok([["Employee ID", "Name"], ["AB 12", "Alex"]]);
    expect(r.issueCount).toBe(1);
    expect(r.issues[0]!.message).toMatch(/no spaces/);
  });
  it("with a minimum length (Employee ID sign-in), short IDs are refused with advice to use random PINs", () => {
    const grid = [["Employee ID", "Name"], ["1001", "Long enough"], ["7", "Too short"], ["123", "Also short"]];
    expect(parseStaffRows(grid).issueCount).toBe(0);
    const r = parseStaffRows(grid, { minIdLength: 4 });
    expect(r.rows).toEqual([]);
    expect(r.issues.map((i) => i.line)).toEqual([3, 4]);
    expect(r.issues[0]!.message).toMatch(/too short to use as a sign-in.*random PINs/);
    expect(revalidateRows([{ employeeId: "12", name: "x" }], { minIdLength: 4 }).issueCount).toBe(1);
    expect(revalidateRows([{ employeeId: "12", name: "x" }]).issueCount).toBe(0);
  });
  it("flags duplicate Employee IDs within the file, case-insensitively, pointing at the first use", () => {
    const r = ok([["Employee ID", "Name"], ["AB12", "One"], ["ab12", "Two"]]);
    expect(r.issues[0]!.message).toMatch(/Row 3.*already used on row 2/);
  });
  it("rejects hidden control characters in names and dates in the ID column", () => {
    expect(ok([["Employee ID", "Name"], ["1", "Alex\u0000Demo"]]).issues[0]!.message).toMatch(/hidden characters/);
    expect(ok([["Employee ID", "Name"], [new Date() as unknown as string, "Alex"]]).issues[0]!.message).toMatch(/date/);
  });
  it("allows formula-looking names (they are stored as text and neutralised on export) but never formula-looking IDs", () => {
    expect(ok([["Employee ID", "Name"], ["1", "=SUM(A1)"]]).rows[0]!.name).toBe("=SUM(A1)");
    expect(ok([["Employee ID", "Name"], ["=1+1", "Alex"]]).issueCount).toBe(1);
    expect(ok([["Employee ID", "Name"], ["@cmd", "Alex"]]).issueCount).toBe(1);
  });
  it("enforces the row limit exactly", () => {
    const make = (n: number) => [["Employee ID", "Name"], ...Array.from({ length: n }, (_, i) => [`E${i}`, `Person ${i}`])];
    expect(ok(make(MAX_IMPORT_ROWS)).rows).toHaveLength(MAX_IMPORT_ROWS);
    const over = ok(make(MAX_IMPORT_ROWS + 1));
    expect(over.rows).toEqual([]);
    expect(over.issues[0]!.message).toMatch(/Too many rows/);
  });
  it("caps how many issues are shown but still counts them all", () => {
    const grid = [["Employee ID", "Name"], ...Array.from({ length: 100 }, (_, i) => [`E${i}`, ""])];
    const r = ok(grid);
    expect(r.issueCount).toBe(100);
    expect(r.issues).toHaveLength(25);
  });
});

describe("revalidateRows (the browser is never trusted)", () => {
  it("accepts good rows and applies the same rules to tampered ones", () => {
    expect(revalidateRows([{ employeeId: "1", name: "A" }]).rows).toEqual([{ employeeId: "1", name: "A" }]);
    expect(revalidateRows([{ employeeId: "=1+1", name: "A" }]).issueCount).toBe(1);
    expect(revalidateRows([{ employeeId: "1", name: "A" }, { employeeId: "1", name: "B" }]).issueCount).toBe(1);
    expect(revalidateRows("nope").issueCount).toBe(1);
    expect(revalidateRows([null, 5, {}]).issueCount).toBeGreaterThan(0);
    expect(revalidateRows(Array.from({ length: 501 }, (_, i) => ({ employeeId: `E${i}`, name: "x" }))).rows).toEqual([]);
  });
});

function xlsx(rows: (string | number)[][]): Uint8Array {
  const col = (i: number) => String.fromCharCode(65 + i);
  const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => typeof v === "number"
    ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>`
    : `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${v.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</t></is></c>`).join("")}</row>`).join("");
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Staff" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheet}</sheetData></worksheet>`),
  });
}
const file = (name: string, bytes: Uint8Array | string) => {
  const u = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return { name, size: u.byteLength, arrayBuffer: async () => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer };
};

describe("readStaffFile", () => {
  it("reads a real .xlsx file end to end (numeric Employee IDs become text)", async () => {
    const grid = await readStaffFile(file("staff.xlsx", xlsx([["Employee ID", "Name"], [1001, "Alex Demo"], ["E-7", "Sam & Co <Sample>"]])));
    const r = parseStaffRows(grid);
    expect(r.issues).toEqual([]);
    expect(r.rows).toEqual([{ employeeId: "1001", name: "Alex Demo" }, { employeeId: "E-7", name: "Sam & Co <Sample>" }]);
  });
  it("reads CSV, including a UTF-8 BOM and Excel's semicolon style", async () => {
    expect(parseStaffRows(await readStaffFile(file("s.csv", "﻿Employee ID;Name\r\n00123;Zoë Demo\r\n"))).rows)
      .toEqual([{ employeeId: "00123", name: "Zoë Demo" }]);
  });
  it("rejects empty, oversized, old .xls, binary, wrong-extension and corrupt files with friendly errors", async () => {
    await expect(readStaffFile(file("e.csv", ""))).rejects.toThrow(ImportFileError);
    await expect(readStaffFile({ name: "big.csv", size: 2_000_000, arrayBuffer: async () => new ArrayBuffer(0) })).rejects.toThrow(/too big/);
    await expect(readStaffFile(file("old.xls", "a,b"))).rejects.toThrow(/\.xls/);
    await expect(readStaffFile(file("x.csv", new Uint8Array([1, 0, 2, 0])))).rejects.toThrow(/doesn't look like/);
    await expect(readStaffFile(file("notes.pdf", "hello"))).rejects.toThrow(/\.xlsx file or a \.csv/);
    await expect(readStaffFile(file("fake.csv", xlsx([["a"]])))).rejects.toThrow(/\.xlsx file or a \.csv/);
    await expect(readStaffFile(file("corrupt.xlsx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9])))).rejects.toThrow(/couldn't read that Excel/);
  });
});

describe("numeric Employee IDs from Excel (B-5)", () => {
  it("warns when IDs arrive as numbers, because leading zeros may have been lost", () => {
    const r = parseStaffRows([["Employee ID", "Name"], [123, "Sam Lee"], [4567, "Ana Cruz"], ["A-12", "Bo Chan"]]);
    expect(r.issueCount).toBe(0);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/2 Employee IDs are stored as numbers/);
    expect(r.warnings[0]).toMatch(/Text/);
  });
  it("does not warn for text IDs such as CSV rows", () => {
    expect(parseStaffRows([["Employee ID", "Name"], ["00123", "Sam Lee"]]).warnings).toEqual([]);
  });
});

describe("Designation column (new features brief, feature 2)", () => {
  it("is optional and read when present, under several common header names", () => {
    expect(parseStaffRows([["Employee ID", "Name"], ["1001", "Alex"]]).rows).toEqual([{ employeeId: "1001", name: "Alex" }]);
    for (const h of ["Designation", "Professional designation", "Role", "Job title", "Position"]) {
      const r = parseStaffRows([["Employee ID", "Name", h], ["1001", "Alex", "  Registered   Nurse (RN) "], ["1002", "Sam", ""]]);
      expect(r.issueCount, h).toBe(0);
      expect(r.rows).toEqual([{ employeeId: "1001", name: "Alex", designation: "Registered Nurse (RN)" }, { employeeId: "1002", name: "Sam" }]);
    }
  });

  it("refuses over-long or hidden-character designations", () => {
    expect(parseStaffRows([["Employee ID", "Name", "Designation"], ["1001", "Alex", "x".repeat(81)]]).issueCount).toBe(1);
    expect(parseStaffRows([["Employee ID", "Name", "Designation"], ["1001", "Alex", "RN\u0007"]]).issueCount).toBe(1);
  });

  it("survives the round trip through the browser and is re-checked", () => {
    expect(revalidateRows([{ employeeId: "1001", name: "Alex", designation: "PCA" }]).rows).toEqual([{ employeeId: "1001", name: "Alex", designation: "PCA" }]);
    expect(revalidateRows([{ employeeId: "1001", name: "Alex", designation: "y".repeat(100) }]).issueCount).toBe(1);
  });
});
