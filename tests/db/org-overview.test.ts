import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
let second = "";
const U = { fm: "cccccccc-0000-4000-8000-0000000000c1", fmBoth: "cccccccc-0000-4000-8000-0000000000c2" };
const as = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const overview = async (user: string, org: string) => (await as(user, (q) => q(`select public.org_overview($1) as o`, [org])))[0]!.o as Record<string, unknown>[];

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  second = (await as(f.a.userId, (q) => q(`select public.create_facility($1, 'Second Home', 'Australia/Perth') as id`, [f.a.orgId])))[0]!.id as string;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  for (const id of Object.values(U)) await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'facility_manager')`, [id, f.a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3), ($4, $2, $3), ($4, $2, $5)`, [U.fm, f.a.orgId, f.a.facilityId, U.fmBoth, second]);
  await act(db, { action: "collect", pin: f.a.staff[0]!.pin, facilityId: f.a.facilityId, qr: f.a.assets[0]!.qr });
  await db.query(`update public.assets set status = 'faulty' where id = $1`, [f.a.assets[1]!.id]);
  await db.query(`update public.custody set due_at = now() - interval '5 hours' where asset_id = $1 and returned_at is null`, [f.a.assets[0]!.id]);
});
afterAll(async () => { await db.close(); });

describe("org_overview", () => {
  it("an owner sees every facility with counts", async () => {
    const rows = await overview(f.a.userId, f.a.orgId);
    expect(rows.map((r) => r.name)).toEqual(["Facility A", "Second Home"]);
    expect(rows[0]).toMatchObject({ available: 1, checked_out: 1, faulty: 1, missing: 0, overdue: 1, staff: 3 });
    expect(rows[1]).toMatchObject({ available: 0, checked_out: 0, staff: 0, overdue: 0 });
  });
  it("a facility manager sees only the facilities they were granted", async () => {
    expect((await overview(U.fm, f.a.orgId)).map((r) => r.name)).toEqual(["Facility A"]);
    expect((await overview(U.fmBoth, f.a.orgId)).map((r) => r.name)).toEqual(["Facility A", "Second Home"]);
  });
  it("another organisation's manager is refused, and the result holds no names of people or equipment", async () => {
    await expect(as(f.b.userId, (q) => q(`select public.org_overview($1)`, [f.a.orgId]))).rejects.toThrow(/Not authorised/);
    const text = JSON.stringify(await overview(f.a.userId, f.a.orgId));
    for (const s of f.a.staff) expect(text).not.toContain(s.name);
    for (const x of f.a.assets) expect(text).not.toContain(x.name);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.org_overview($1)`, [f.a.orgId]))).rejects.toThrow();
  });
});
