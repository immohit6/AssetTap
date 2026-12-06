import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
const U = {
  enrolled: "eeeeeeee-0000-4000-8000-0000000000e1",   // owner with a verified authenticator factor
  half: "eeeeeeee-0000-4000-8000-0000000000e2",       // owner who started enrolling but never confirmed a code
  none: "eeeeeeee-0000-4000-8000-0000000000e3",       // owner with no factor
  fm: "eeeeeeee-0000-4000-8000-0000000000e4",         // facility manager with a verified factor
};
beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  const role = (u: string, r: string) => db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, a.orgId, r]);
  await role(U.enrolled, "owner"); await role(U.half, "owner"); await role(U.none, "owner"); await role(U.fm, "facility_manager");
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [U.fm, a.orgId, a.facilityId]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'unverified'), ($3, 'verified')`, [U.enrolled, U.half, U.fm]);
});
afterAll(async () => { await db.close(); });

/** Run as a manager on a session of the given assurance level (aal1 = password only, aal2 = password plus code). */
const as = <T,>(user: string, aal: "aal1" | "aal2", fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const facilities = (user: string, aal: "aal1" | "aal2") => as(user, aal, (q) => q(`select name from public.facilities`));
const addFacility = (user: string, aal: "aal1" | "aal2", name: string) =>
  as(user, aal, (q) => q(`select public.create_facility($1, $2, 'Australia/Sydney') as id`, [a.orgId, name]));

describe("manager functions need the authenticator code once a person has enrolled", () => {
  it("an enrolled owner on a password-only session sees nothing and can change nothing", async () => {
    expect(await facilities(U.enrolled, "aal1")).toEqual([]);
    await expect(addFacility(U.enrolled, "aal1", "Sneaky")).rejects.toThrow(/Not authorised/);
    expect((await as(U.enrolled, "aal1", (q) => q(`select public.my_permissions($1, $2) as p`, [a.orgId, a.facilityId])))[0]!.p).toEqual([]);
  });

  it("the same owner works normally once the code has been entered (aal2)", async () => {
    expect((await facilities(U.enrolled, "aal2")).length).toBeGreaterThan(0);
    expect((await addFacility(U.enrolled, "aal2", "Legit")).length).toBe(1);
    const perms = (await as(U.enrolled, "aal2", (q) => q(`select public.my_permissions($1, $2) as p`, [a.orgId, a.facilityId])))[0]!.p as string[];
    expect(perms).toContain("manage_assets");
  });

  it("a missing or unknown assurance claim counts as password-only", async () => {
    await expect(withRole(db, "authenticated", U.enrolled, (tx) => tx.query(`select public.create_facility($1, 'X', 'Australia/Sydney')`, [a.orgId]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.enrolled, "aal3" as "aal1", (q) => q(`select public.create_facility($1, 'X', 'Australia/Sydney')`, [a.orgId]))).rejects.toThrow(/Not authorised/);
  });

  it("scoped roles are held to the same rule", async () => {
    expect(await facilities(U.fm, "aal1")).toEqual([]);
    expect((await facilities(U.fm, "aal2")).length).toBe(1);
  });

  it("a person with no factor, or only an unconfirmed one, is not locked out (the app makes owners enrol)", async () => {
    expect((await facilities(U.none, "aal1")).length).toBeGreaterThan(0);
    expect((await addFacility(U.none, "aal1", "Fine")).length).toBe(1);
    expect((await facilities(U.half, "aal1")).length).toBeGreaterThan(0);
  });

  it("the rule is per person: someone else's factor does not affect this person", async () => {
    expect((await facilities(U.none, "aal1")).length).toBeGreaterThan(0);
    expect(await facilities(U.enrolled, "aal1")).toEqual([]);
  });

  it("the helper is not callable by app roles, and staff-facing service functions are unaffected", async () => {
    await expect(withRole(db, "authenticated", U.none, (tx) => tx.query(`select public._mfa_ok()`))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public._mfa_ok()`))).rejects.toThrow(/permission denied/);
    const r = await withRole(db, "service_role", null, (tx) => tx.query(`select public.sweep_alerts() as r`));
    expect(r.rows.length).toBe(1);
  });
});
