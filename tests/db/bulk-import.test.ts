import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, PEPPER, withRole, type Fixtures, type Org } from "./helpers";
import { generatePin, hashCredential, hashPin } from "@/lib/pin";

let db: PGlite;
let f: Fixtures;
let a: Org;

beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

interface Bulk { created: { employee_ref: string; id: string }[]; skipped_existing: string[]; retry_pin: string[] }
const row = (ref: string, name: string, pin = generatePin(), facilityId = a.facilityId) =>
  ({ employee_ref: ref, display_name: name, pin_hash: hashPin(PEPPER, facilityId, pin), pin });
const bulk = (rows: ReturnType<typeof row>[], org: Org = a): Promise<Bulk> =>
  withRole(db, "authenticated", org.userId, async (tx) => {
    const payload = rows.map((r) => ({ employee_ref: r.employee_ref, display_name: r.display_name, pin_hash: r.pin_hash }));
    return (await tx.query<{ r: Bulk }>(`select public.create_staff_bulk($1, $2::jsonb) as r`, [org.facilityId, JSON.stringify(payload)])).rows[0]!.r;
  });

describe("Employee ID as the sign-in (end to end in the database)", () => {
  const idRow = (ref: string, name: string) => ({ employee_ref: ref, display_name: name, pin_hash: hashCredential(PEPPER, a.facilityId, ref), pin: "" });

  it("people imported in ID mode can sign in with their ID in any letter case, and collect and return", async () => {
    const r = await bulk([idRow("Zed-5001", "Id Person One"), idRow("zed-5002", "Id Person Two")]);
    expect(r.created).toHaveLength(2);
    for (const typed of ["Zed-5001", "ZED-5001", "zed-5001", "  zed-5001  "]) {
      const hello = await act(db, { pin: typed, facilityId: a.facilityId, qr: a.assets[0]!.qr, source: `src:${typed}` });
      expect(hello, typed).toMatchObject({ ok: true, staff_name: "Id Person One" });
    }
    const collect = await act(db, { action: "collect", pin: "ZED-5001", facilityId: a.facilityId, qr: a.assets[1]!.qr });
    expect(collect).toMatchObject({ ok: true, staff_name: "Id Person One" });
    const other = await act(db, { action: "return", pin: "zed-5002", facilityId: a.facilityId, qr: a.assets[1]!.qr });
    expect(other).toMatchObject({ ok: false, code: "not_holder" });
  });

  it("an ID is not a sign-in at another facility, and a wrong ID gets the same generic error as a wrong PIN", async () => {
    const elsewhere = await act(db, { pin: "zed-5001", facilityId: f.b.facilityId, qr: f.b.assets[0]!.qr });
    const wrong = await act(db, { pin: "zed-9999", facilityId: a.facilityId, qr: a.assets[0]!.qr, source: "src:x" });
    expect(elsewhere).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(wrong).toMatchObject({ ok: false, code: "invalid_pin" });
  });

  it("an Employee ID that equals someone's existing PIN is reported as a collision, not silently accepted", async () => {
    const r = await bulk([idRow("111111", "Would Collide")]);
    expect(r.retry_pin).toEqual(["111111"]);
    expect(r.created).toEqual([]);
  });

  it("Reset PIN (a random PIN) replaces the Employee ID as that person's sign-in", async () => {
    const id = await db.query<{ id: string }>(`select id from public.staff where facility_id = $1 and lower(employee_ref) = 'zed-5002'`, [a.facilityId]);
    await withRole(db, "authenticated", a.userId, (tx) =>
      tx.query(`select public.set_staff_pin($1, $2)`, [id.rows[0]!.id, hashCredential(PEPPER, a.facilityId, "654321")]));
    expect(await act(db, { pin: "zed-5002", facilityId: a.facilityId, qr: a.assets[2]!.qr, source: "src:old" })).toMatchObject({ code: "invalid_pin" });
    expect(await act(db, { pin: "654321", facilityId: a.facilityId, qr: a.assets[2]!.qr, source: "src:new" })).toMatchObject({ ok: true, staff_name: "Id Person Two" });
  });
});

describe("create_staff_bulk", () => {
  it("creates everyone, stores the Employee ID, and the new PINs work", async () => {
    const rows = [row("E-1001", "Imported One", "401001"), row("E-1002", "Imported Two", "401002"), row("e-1003", "Imported Three", "401003")];
    const r = await bulk(rows);
    expect(r.created.map((c) => c.employee_ref)).toEqual(["E-1001", "E-1002", "e-1003"]);
    expect(r.skipped_existing).toEqual([]);
    expect(r.retry_pin).toEqual([]);
    const staff = await withRole(db, "authenticated", a.userId, async (tx) =>
      (await tx.query<{ display_name: string; employee_ref: string; active: boolean }>(
        `select display_name, employee_ref, active from public.staff where employee_ref like 'E-100%' or employee_ref = 'e-1003' order by employee_ref`)).rows);
    expect(staff).toEqual([
      { display_name: "Imported One", employee_ref: "E-1001", active: true },
      { display_name: "Imported Two", employee_ref: "E-1002", active: true },
      { display_name: "Imported Three", employee_ref: "e-1003", active: true },
    ]);
    const hello = await act(db, { pin: "401002", facilityId: a.facilityId, qr: a.assets[0]!.qr });
    expect(hello).toMatchObject({ ok: true, staff_name: "Imported Two" });
  });

  it("re-uploading the same file is safe: existing Employee IDs are skipped and nothing changes (case-insensitive)", async () => {
    const before = await db.query<{ n: number }>(`select count(*)::int n from public.staff where facility_id = $1`, [a.facilityId]);
    const r = await bulk([row("E-1001", "Different Name"), row("E-1003", "Another Name"), row("E-2000", "Brand New", "402000")]);
    expect(r.skipped_existing.sort()).toEqual(["E-1001", "E-1003"]);
    expect(r.created.map((c) => c.employee_ref)).toEqual(["E-2000"]);
    const after = await db.query<{ n: number }>(`select count(*)::int n from public.staff where facility_id = $1`, [a.facilityId]);
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n + 1);
    const name = await db.query<{ display_name: string; pin_ok: boolean }>(
      `select display_name, pin_hash = $2 as pin_ok from public.staff where facility_id = $1 and employee_ref = 'E-1001'`,
      [a.facilityId, hashPin(PEPPER, a.facilityId, "401001")]);
    expect(name.rows[0]).toEqual({ display_name: "Imported One", pin_ok: true });
  });

  it("a PIN that collides with an existing person is reported for retry, not an error, and the rest still import", async () => {
    const r = await bulk([row("E-3000", "Collider", "111111"), row("E-3001", "Fine", "403001")]);
    expect(r.retry_pin).toEqual(["E-3000"]);
    expect(r.created.map((c) => c.employee_ref)).toEqual(["E-3001"]);
    const retry = await bulk([row("E-3000", "Collider", "403000")]);
    expect(retry.created.map((c) => c.employee_ref)).toEqual(["E-3000"]);
  });

  it("the same Employee ID can exist in a different facility", async () => {
    const r = await bulk([row("E-1001", "Org B person", "404001", f.b.facilityId)], f.b);
    expect(r.created).toHaveLength(1);
  });

  it("is audited as one summary entry, with no PINs or hashes in the log", async () => {
    const log = await db.query<{ detail: string; actor_user_id: string }>(
      `select detail, actor_user_id from public.audit_log where action = 'staff_bulk_imported' and org_id = $1 and detail like '3 created%' order by created_at`, [a.orgId]);
    expect(log.rows[0]).toEqual({ detail: "3 created, 0 skipped (already existed)", actor_user_id: a.userId });
    expect(JSON.stringify(log.rows)).not.toMatch(/[0-9a-f]{64}/);
  });

  it("another organisation's manager cannot import into this facility", async () => {
    await expect(bulk([row("X-1", "Intruder")], f.b).then(() => withRole(db, "authenticated", f.b.userId, (tx) =>
      tx.query(`select public.create_staff_bulk($1, '[{"employee_ref":"X-9","display_name":"Intruder","pin_hash":"${"a".repeat(64)}"}]'::jsonb)`, [a.facilityId]))))
      .rejects.toThrow(/Not authorised/);
    const n2 = await db.query<{ n: number }>(`select count(*)::int n from public.staff where employee_ref in ('X-9')`);
    expect(n2.rows[0]!.n).toBe(0);
  });

  it("anonymous and staff-action roles cannot call it", async () => {
    for (const [role, ok] of [["anon", false], ["service_role", false], ["authenticated", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.create_staff_bulk(uuid, jsonb)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });

  it("rejects empty, oversized and malformed payloads, and bad Employee IDs", async () => {
    const call = (payload: unknown) => withRole(db, "authenticated", a.userId, (tx) =>
      tx.query(`select public.create_staff_bulk($1, $2::jsonb)`, [a.facilityId, JSON.stringify(payload)]));
    await expect(call([])).rejects.toThrow(/between 1 and 500/);
    await expect(call({ not: "an array" })).rejects.toThrow(/between 1 and 500/);
    await expect(call(Array.from({ length: 501 }, (_, i) => ({ employee_ref: `R${i}`, display_name: "x", pin_hash: "a".repeat(64) })))).rejects.toThrow(/between 1 and 500/);
    await expect(call([{ employee_ref: "OK1", display_name: "x" }])).rejects.toThrow(/needs an employee ID/);
    await expect(call([{ employee_ref: "=cmd|' /C calc'!A0", display_name: "x", pin_hash: "b".repeat(64) }])).rejects.toThrow();
    await expect(call([{ employee_ref: "OK2", display_name: "x", pin_hash: "not-a-hash" }])).rejects.toThrow();
  });

  it("scales to the 500 limit in one call", async () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ employee_ref: `BULK${i}`, display_name: `Bulk ${i}`, pin_hash: hashPin(PEPPER, a.facilityId, String(500000 + i)) }));
    const r = await withRole(db, "authenticated", a.userId, async (tx) =>
      (await tx.query<{ r: Bulk }>(`select public.create_staff_bulk($1, $2::jsonb) as r`, [a.facilityId, JSON.stringify(rows)])).rows[0]!.r);
    expect(r.created).toHaveLength(500);
  });
});
