import { describe, expect, it } from "vitest";
import { runBulkImport, type BulkRpc } from "@/lib/bulk-staff";
import { hashCredential, hashPin } from "@/lib/pin";

const PEPPER = "unit-test-pepper-0123456789";
const FAC = "11111111-2222-4333-8444-555555555555";
const rows = [{ employeeId: "1", name: "A" }, { employeeId: "2", name: "B" }, { employeeId: "3", name: "C" }];

describe("runBulkImport, Employee ID mode", () => {
  const idRows = [{ employeeId: "E-1001", name: "A" }, { employeeId: "e1002", name: "B" }];
  it("signs people in with their Employee ID: no PIN is generated, and the hash is of the lower-cased ID", async () => {
    const sent: { employee_ref: string; pin_hash: string }[] = [];
    const rpc: BulkRpc = async (r) => { sent.push(...r); return { data: { created: r.map((x) => ({ employee_ref: x.employee_ref })), skipped_existing: [], retry_pin: [] }, error: null }; };
    const out = await runBulkImport({ rows: idRows, facilityId: FAC, pepper: PEPPER, rpc, mode: "employee_id" });
    expect(out.mode).toBe("employee_id");
    expect(out.created.map((c) => c.pin)).toEqual([null, null]);
    expect(sent[0]!.pin_hash).toBe(hashCredential(PEPPER, FAC, "e-1001"));
    expect(sent[0]!.pin_hash).toBe(hashCredential(PEPPER, FAC, "E-1001"));
    expect(sent[1]!.pin_hash).toBe(hashCredential(PEPPER, FAC, "E1002"));
  });
  it("makes exactly one database call and reports an ID that collides with someone's sign-in as a conflict, never retrying", async () => {
    let calls = 0;
    const rpc: BulkRpc = async (r) => { calls++; return { data: { created: r.filter((x) => x.employee_ref !== "e1002").map((x) => ({ employee_ref: x.employee_ref })), skipped_existing: [], retry_pin: ["e1002"] }, error: null }; };
    const out = await runBulkImport({ rows: idRows, facilityId: FAC, pepper: PEPPER, rpc, mode: "employee_id" });
    expect(calls).toBe(1);
    expect(out.conflicts).toEqual([idRows[1]]);
    expect(out.failed).toEqual([]);
    expect(out.created.map((c) => c.employeeId)).toEqual(["E-1001"]);
  });
});

describe("runBulkImport", () => {
  it("creates everyone with distinct 6-digit PINs whose hashes are what was sent to the database", async () => {
    const sent: { employee_ref: string; pin_hash: string }[] = [];
    const rpc: BulkRpc = async (r) => { sent.push(...r); return { data: { created: r.map((x) => ({ employee_ref: x.employee_ref })), skipped_existing: [], retry_pin: [] }, error: null }; };
    const out = await runBulkImport({ rows, facilityId: FAC, pepper: PEPPER, rpc });
    expect(out.created).toHaveLength(3);
    expect(new Set(out.created.map((c) => c.pin)).size).toBe(3);
    for (const c of out.created) {
      expect(c.pin).toMatch(/^\d{6}$/);
      expect(sent.find((s) => s.employee_ref === c.employeeId)!.pin_hash).toBe(hashPin(PEPPER, FAC, c.pin!));
    }
    expect(JSON.stringify(sent)).not.toMatch(/"\d{6}"/); // the database never receives a PIN
  });

  it("redraws a PIN that collided and only retries that person", async () => {
    const calls: string[][] = [];
    const rpc: BulkRpc = async (r) => {
      calls.push(r.map((x) => x.employee_ref));
      const collide = calls.length === 1 ? ["2"] : [];
      return { data: { created: r.filter((x) => !collide.includes(x.employee_ref)).map((x) => ({ employee_ref: x.employee_ref })), skipped_existing: [], retry_pin: collide }, error: null };
    };
    const out = await runBulkImport({ rows, facilityId: FAC, pepper: PEPPER, rpc });
    expect(calls).toEqual([["1", "2", "3"], ["2"]]);
    expect(out.created.map((c) => c.employeeId).sort()).toEqual(["1", "2", "3"]);
    expect(out.failed).toEqual([]);
  });

  it("reports people who already exist as skipped, without a PIN", async () => {
    const rpc: BulkRpc = async (r) => ({ data: { created: r.filter((x) => x.employee_ref !== "1").map((x) => ({ employee_ref: x.employee_ref })), skipped_existing: ["1"], retry_pin: [] }, error: null });
    const out = await runBulkImport({ rows, facilityId: FAC, pepper: PEPPER, rpc });
    expect(out.skipped).toEqual([rows[0]]);
    expect(out.created.map((c) => c.employeeId)).toEqual(["2", "3"]);
  });

  it("gives up cleanly after repeated collisions", async () => {
    let n = 0;
    const rpc: BulkRpc = async () => { n++; return { data: { created: [], skipped_existing: [], retry_pin: ["1"] }, error: null }; };
    const out = await runBulkImport({ rows: [rows[0]!], facilityId: FAC, pepper: PEPPER, rpc });
    expect(n).toBe(6);
    expect(out.failed).toEqual([rows[0]]);
  });

  it("keeps what was already created if a later round errors, and says so", async () => {
    let n = 0;
    const rpc: BulkRpc = async (r) => {
      n++;
      if (n === 2) return { data: null, error: { message: "boom" } };
      return { data: { created: r.filter((x) => x.employee_ref !== "2").map((x) => ({ employee_ref: x.employee_ref })), skipped_existing: [], retry_pin: ["2"] }, error: null };
    };
    const out = await runBulkImport({ rows, facilityId: FAC, pepper: PEPPER, rpc });
    expect(out.created.map((c) => c.employeeId).sort()).toEqual(["1", "3"]);
    expect(out.failed.map((f) => f.employeeId)).toEqual(["2"]);
    expect(out.error).toBe("boom");
  });
});
