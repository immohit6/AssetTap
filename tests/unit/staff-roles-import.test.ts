import { describe, expect, it } from "vitest";
import { parseDelimited } from "@/lib/staff-import";
import { parseRoleRows, ROLE_IMPORT_HEADERS, roleTemplateCsv } from "@/lib/staff-roles-import";

describe("staff roles import file", () => {
  it("the downloadable template parses back into rows with the designation and operational role", () => {
    const p = parseRoleRows(parseDelimited(roleTemplateCsv()));
    expect(p.issues).toEqual([]);
    expect(p.rows).toHaveLength(3);
    expect(p.rows[1]).toMatchObject({ employee_ref: "1002", designation: "RN", acting_role: "Team Leader", acting_until: "2026-12-31" });
    expect(p.facilityNames).toEqual(["Main House"]);
    expect(roleTemplateCsv()).toContain(ROLE_IMPORT_HEADERS.join(","));
  });
  it("finds columns by name in any order and ignores blank lines", () => {
    const p = parseRoleRows([["Professional designation", "Name", "Employee ID"], ["", "", ""], ["PCA", "A  B", "7"]]);
    expect(p.rows).toEqual([{ employee_ref: "7", display_name: "A B", designation: "PCA", category: "", acting_role: "", acting_until: "" }]);
  });
  it("stops on structural problems only (missing columns, empty file, too many rows); data problems go to the database preview", () => {
    expect(parseRoleRows([["Employee ID", "Name"], ["1", "A"]]).issues[0]!.message).toMatch(/Professional designation/);
    expect(parseRoleRows([]).issues[0]!.message).toMatch(/empty/);
    expect(parseRoleRows([["Employee ID", "Name", "Designation"], ["1", "A", "PCA"], ["2", "B", "PCA"]], 1).issues[0]!.message).toMatch(/Too many rows/);
    const p = parseRoleRows([["Employee ID", "Name", "Designation"], ["", "", ""], ["1", "", "Wizard"]]);
    expect(p.issues).toEqual([]);
    expect(p.rows[0]).toMatchObject({ designation: "Wizard", display_name: "" });
  });
});
