import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, addStaffWithPin, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

// Feature 2: staff designations from the import drive phone allocation, and many phones can be allocated in one step.
let db: PGlite;
let f: Fixtures;
let fac = "";
const VIEWER = "dddddddd-0000-4000-8000-0000000002d4";
const OWNER = () => f.a.userId;
type Row = Record<string, unknown>;
const call = async (user: string, sql: string, p: unknown[] = []) =>
  (await withRole(db, "authenticated", user, (tx) => tx.query<{ r: Row }>(`select ${sql} as r`, p))).rows[0]!.r;

const people: Record<string, { id: string; pin: string; ref: string }> = {};
const phones: Record<string, { id: string; qr: string }> = {};
let seq = 820000;
async function person(key: string) {
  const pin = String(++seq);
  const s = await addStaffWithPin(db, OWNER(), { orgId: f.a.orgId, facilityId: fac }, `Ward ${key}`, `wd-${key}`, pin);
  people[key] = { id: s.id, pin, ref: `wd-${key}` };
}
async function phone(key: string) {
  const r = await call(OWNER(), `public.dock_phone_add($1, $2, $3, $4, null)`, [fac, `Ward phone ${key}`, `0411000${++seq % 1000}`, String(seq % 10000)]);
  phones[key] = { id: r.id as string, qr: (await db.query<{ qr_token: string }>(`select qr_token from public.assets where id = $1`, [r.id])).rows[0]!.qr_token };
}
const collect = (who: string, p: string) => act(db, { action: "collect", pin: people[who]!.pin, facilityId: fac, qr: phones[p]!.qr });
const giveBack = (who: string, p: string) => act(db, { action: "return", pin: people[who]!.pin, facilityId: fac, qr: phones[p]!.qr });
const bulk = (user: string, keys: string[], mode: string, o: { pool?: string | null; roles?: string[] } = {}) =>
  call(user, `public.dock_allocation_set_bulk($1, $2::uuid[], $3, $4, $5::text[], 'test')`, [fac, keys.map((k) => phones[k]?.id ?? k), mode, o.pool ?? null, o.roles ?? []]);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  fac = (await call(OWNER(), `public.create_facility($1, 'Ward House', 'Australia/Sydney')`, [f.a.orgId])) as unknown as string;
  await db.query(`insert into auth.users (id, email) values ($1, 'wview@example.test')`, [VIEWER]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [VIEWER, f.a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [VIEWER, f.a.orgId, fac]);
  for (const k of ["rn", "en", "tl", "pca", "pca2", "none"]) await person(k);
  for (const k of ["rn1", "en1", "tl1", "pool1", "pool2"]) await phone(k);
});
afterAll(async () => { await db.close(); });

describe("designations", () => {
  it("every organisation has the standard designations from the start", async () => {
    const n = await db.query<{ n: number }>(`select count(*)::int as n from public.job_roles where org_id = $1 and key in ('registered_nurse', 'enrolled_nurse', 'team_leader', 'pca')`, [f.b.orgId]);
    expect(n.rows[0]!.n).toBe(4);
    const org = await db.query<{ id: string }>(`insert into public.organizations (name) values ('Brand New Care') returning id`);
    const m = await db.query<{ n: number }>(`select count(*)::int as n from public.job_roles where org_id = $1`, [org.rows[0]!.id]);
    expect(m.rows[0]!.n).toBeGreaterThan(30);
  });

  it("the import's Designation values (RN, EN, Team Leader, PCA) are recognised and set for people without one", async () => {
    const rows = [["rn", "RN"], ["en", "Enrolled Nurse (EN)"], ["tl", "Team Leader"], ["pca", "PCA"], ["pca2", "Personal Care Assistant"]]
      .map(([k, d]) => ({ employee_ref: people[k!]!.ref, display_name: `Ward ${k}`, designation: d, category: "permanent", acting_role: "", acting_until: "" }));
    const r = await call(OWNER(), `public.dock_staff_import_apply_roles($1, $2::jsonb)`, [fac, JSON.stringify(rows)]);
    expect((r.roles_set as string[]).sort()).toEqual(["wd-en", "wd-pca", "wd-pca2", "wd-rn", "wd-tl"]);
    // a second import with a different designation does not silently change it
    const again = await call(OWNER(), `public.dock_staff_import_apply_roles($1, $2::jsonb)`, [fac, JSON.stringify([{ ...rows[0], designation: "PCA" }])]);
    expect(again.not_changed).toEqual([{ employee_ref: "wd-rn", status: "conflict_existing_role" }]);
  });
});

describe("bulk allocation by designation, and enforcement at collection", () => {
  let pcaPool = "";
  beforeAll(async () => {
    const pca = (await db.query<{ id: string }>(`select id from public.job_roles where org_id = $1 and key = 'pca'`, [f.a.orgId])).rows[0]!.id;
    pcaPool = (await call(OWNER(), `public.dock_pool_save($1, null, 'PCA pool', false, $2::uuid[], null, true)`, [fac, [pca]])).id as string;
  });

  it("allocates several phones in one step and audits each one", async () => {
    expect(await bulk(OWNER(), ["rn1"], "dedicated", { roles: ["RN"] })).toMatchObject({ ok: true, changed: 1 });
    expect(await bulk(OWNER(), ["en1"], "dedicated", { roles: ["EN"] })).toMatchObject({ changed: 1 });
    expect(await bulk(OWNER(), ["tl1"], "dedicated", { roles: ["Team Leader"] })).toMatchObject({ changed: 1 });
    expect(await bulk(OWNER(), ["pool1", "pool2"], "pool", { pool: pcaPool })).toMatchObject({ changed: 2 });
    const audits = await db.query<{ n: number }>(`select count(*)::int as n from public.audit_log where action = 'allocation_changed' and facility_id = $1`, [fac]);
    expect(audits.rows[0]!.n).toBe(5);
  });

  it("PCAs may take any phone from the PCA pool", async () => {
    expect((await collect("pca", "pool1")).ok).toBe(true);
    expect((await collect("pca2", "pool2")).ok).toBe(true);
    await giveBack("pca", "pool1"); await giveBack("pca2", "pool2");
  });

  it("RNs, ENs and Team Leaders must use their allocated phones: pool phones are refused", async () => {
    for (const who of ["rn", "en", "tl"]) {
      const r = await collect(who, "pool1");
      expect(r.ok, who).toBe(false);
      expect(r.code).toBe("not_allocated");
    }
    expect((await collect("rn", "rn1")).ok).toBe(true);
    expect((await collect("en", "en1")).ok).toBe(true);
    expect((await collect("tl", "tl1")).ok).toBe(true);
    await giveBack("rn", "rn1"); await giveBack("en", "en1"); await giveBack("tl", "tl1");
  });

  it("unauthorised collection is blocked: a PCA cannot take an RN phone, an RN cannot take an EN phone, no designation gets nothing", async () => {
    expect((await collect("pca", "rn1")).code).toBe("not_allocated");
    expect((await collect("rn", "en1")).code).toBe("not_allocated");
    expect((await collect("none", "rn1")).code).toBe("not_allocated");
    expect((await collect("none", "pool1")).code).toBe("not_allocated");
  });

  it("managers can change a phone's allocation later; it applies at once", async () => {
    await bulk(OWNER(), ["en1"], "dedicated", { roles: ["EN", "RN"] });
    expect((await collect("rn", "en1")).ok).toBe(true);
    await giveBack("rn", "en1");
  });

  it("refuses unknown designations, phones from elsewhere, duplicates, and people without allocation rights", async () => {
    await expect(bulk(OWNER(), ["rn1"], "dedicated", { roles: ["Astronaut"] })).rejects.toThrow(/not recognised/);
    await expect(bulk(OWNER(), [f.a.assets[0]!.id], "dedicated", { roles: ["RN"] })).rejects.toThrow(/this facility/);
    await expect(bulk(OWNER(), ["rn1", "rn1"], "dedicated", { roles: ["RN"] })).rejects.toThrow(/once/);
    await expect(bulk(VIEWER, ["rn1"], "dedicated", { roles: ["RN"] })).rejects.toThrow();
    await expect(bulk(f.b.userId, ["rn1"], "dedicated", { roles: ["RN"] })).rejects.toThrow();
  });

  it("is all or nothing: one bad phone leaves the others unchanged", async () => {
    const before = await db.query(`select asset_id, mode from public.asset_allocations where asset_id = $1`, [phones.pool1!.id]);
    await expect(bulk(OWNER(), ["pool1", f.a.assets[1]!.id], "none")).rejects.toThrow();
    expect((await db.query(`select asset_id, mode from public.asset_allocations where asset_id = $1`, [phones.pool1!.id])).rows).toEqual(before.rows);
  });
});
