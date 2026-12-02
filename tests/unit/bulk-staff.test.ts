import { describe, expect, it } from "vitest";
import { runBulkImport, type BulkRpc } from "@/lib/bulk-staff";
import { hashSetupCode } from "@/lib/pin";
import { normaliseSetupCode } from "@/lib/pin-format";

const PEPPER = "unit-test-pepper-0123456789abcdef";
const ORG = "11111111-2222-4333-8444-555555555555";
const FAC = "99999999-2222-4333-8444-555555555555";
const rows = [{ employeeId: "E-1", name: "Alex" }, { employeeId: "E-2", name: "Sam" }, { employeeId: "E-3", name: "Jo" }];

describe("runBulkImport (setup codes)", () => {
  it("sends only hashes, returns one distinct code per new person, and the hashes match the codes", async () => {
    let sent: { employee_ref: string; display_name: string; setup_hash: string }[] = [];
    const rpc: BulkRpc = async (r) => { sent = r; return { data: { created: r.map((x) => ({ employee_ref: x.employee_ref, id: "i-" + x.employee_ref })), skipped_existing: [] }, error: null }; };
    const out = await runBulkImport({ rows, orgId: ORG, facilityId: FAC, pepper: PEPPER, rpc });
    expect(out.created).toHaveLength(3);
    expect(new Set(out.created.map((c) => c.code)).size).toBe(3);
    for (const c of out.created) {
      expect(c.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      const hash = sent.find((s) => s.employee_ref === c.employeeId)!.setup_hash;
      expect(hash).toBe(hashSetupCode(PEPPER, ORG, c.employeeId, normaliseSetupCode(c.code)));
    }
    expect(JSON.stringify(sent)).not.toMatch(/[A-Z2-9]{4}-[A-Z2-9]{4}/);        // no code ever leaves in the payload
  });

  it("reports existing people as skipped and gives them no code", async () => {
    const rpc: BulkRpc = async () => ({ data: { created: [{ employee_ref: "E-1", id: "a" }], skipped_existing: ["E-2", "E-3"] }, error: null });
    const out = await runBulkImport({ rows, orgId: ORG, facilityId: FAC, pepper: PEPPER, rpc });
    expect(out.created.map((c) => c.employeeId)).toEqual(["E-1"]);
    expect(out.skipped.map((r) => r.employeeId)).toEqual(["E-2", "E-3"]);
    expect(out.failed).toEqual([]);
  });

  it("an error from the database creates nobody and returns every row as failed", async () => {
    const rpc: BulkRpc = async () => ({ data: null, error: { message: "boom" } });
    const out = await runBulkImport({ rows, orgId: ORG, facilityId: FAC, pepper: PEPPER, rpc });
    expect(out.created).toEqual([]);
    expect(out.failed).toHaveLength(3);
    expect(out.error).toBe("boom");
  });
});
