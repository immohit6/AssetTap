import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, randomHash, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

type Bulk = { created: { employee_ref: string; id: string }[]; skipped_existing: string[] };
const row = (ref: string, name = `Person ${ref}`) => ({ employee_ref: ref, display_name: name, setup_hash: randomHash() });
const bulk = async (rows: unknown[], org: Org = a, as: Org = a) =>
  withRole(db, "authenticated", as.userId, async (tx) =>
    (await tx.query<{ r: Bulk }>(`select public.create_staff_bulk($1, $2::jsonb) as r`, [org.facilityId, JSON.stringify(rows)])).rows[0]!.r);

describe("create_staff_bulk (setup-code import)", () => {
  it("creates people who must set up a PIN: no working credential exists yet", async () => {
    const r = await bulk([row("E-1001", "Alex Import"), row("E-1002", "Sam Import")]);
    expect(r.created.map((c) => c.employee_ref).sort()).toEqual(["E-1001", "E-1002"]);
    const p = await db.query<{ employee_ref: string; credential_state: string; pin_hash: string | null; has_setup: boolean; expires_ok: boolean }>(
      `select p.employee_ref, p.credential_state, p.pin_hash, p.setup_hash is not null as has_setup,
              p.setup_expires_at > now() + interval '6 days' as expires_ok
         from public.people p join public.staff s on s.person_id = p.id where s.facility_id = $1 and p.employee_ref like 'E-100%' order by 1`, [a.facilityId]);
    expect(p.rows).toEqual([
      { employee_ref: "E-1001", credential_state: "setup_pending", pin_hash: null, has_setup: true, expires_ok: true },
      { employee_ref: "E-1002", credential_state: "setup_pending", pin_hash: null, has_setup: true, expires_ok: true },
    ]);
  });

  it("re-uploading is safe: existing Employee IDs are skipped, whatever the letter case", async () => {
    const before = (await db.query<{ n: number }>(`select count(*)::int n from public.people where org_id = $1`, [a.orgId])).rows[0]!.n;
    const r = await bulk([row("e-1001"), row("E-1003")]);
    expect(r.skipped_existing).toEqual(["e-1001"]);
    expect(r.created.map((c) => c.employee_ref)).toEqual(["E-1003"]);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.people where org_id = $1`, [a.orgId])).rows[0]!.n).toBe(before + 1);
  });

  it("an Employee ID is unique across the whole organisation, but the same ID can exist in another organisation", async () => {
    const r = await bulk([row("E-1001")], f.b, f.b);
    expect(r.created).toHaveLength(1);
  });

  it("is audited as one summary entry with no codes or hashes", async () => {
    await bulk([row("E-2001"), row("E-2002")]);
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'staff_bulk_imported' order by created_at desc limit 1`);
    expect(log.rows[0]!.detail).toBe("2 added, 0 skipped");
    expect(JSON.stringify(log.rows)).not.toMatch(/[0-9a-f]{64}/);
  });

  it("another organisation's manager cannot import into this facility", async () => {
    await expect(bulk([row("X-9")], a, f.b)).rejects.toThrow(/Not authorised/);
  });

  it("only managers can call it", async () => {
    for (const [role, ok] of [["anon", false], ["service_role", false], ["authenticated", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.create_staff_bulk(uuid, jsonb)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });

  it("rejects empty, oversized and malformed payloads, bad IDs and bad hashes", async () => {
    await expect(bulk([])).rejects.toThrow(/between 1 and 500/);
    await expect(bulk(Array.from({ length: 501 }, (_, i) => row(`R${i}`)))).rejects.toThrow(/between 1 and 500/);
    await expect(bulk([row("=cmd|' /C calc'!A0")])).rejects.toThrow();
    await expect(bulk([{ employee_ref: "OK2", display_name: "x", setup_hash: "not-a-hash" }])).rejects.toThrow();
    await expect(bulk([{ employee_ref: "OK3", display_name: "", setup_hash: randomHash() }])).rejects.toThrow();
  });

  it("scales to the 500 limit in one call", async () => {
    const r = await bulk(Array.from({ length: 500 }, (_, i) => row(`BULK${i}`, `Bulk ${i}`)));
    expect(r.created).toHaveLength(500);
  });
});
