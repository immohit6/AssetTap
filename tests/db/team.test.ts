import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
const U = { admin: "eeeeeeee-0000-4000-8000-0000000000f1", fm: "eeeeeeee-0000-4000-8000-0000000000f2", tech: "eeeeeeee-0000-4000-8000-0000000000f3" };
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const as = <T,>(user: string, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  const role = (u: string, r: string) => db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, a.orgId, r]);
  await role(U.admin, "org_admin"); await role(U.fm, "facility_manager"); await role(U.tech, "maintenance_technician");
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3), ($4, $2, $3)`, [U.fm, a.orgId, a.facilityId, U.tech]);
});
afterAll(async () => { await db.close(); });

describe("team list", () => {
  it("owners and administrators see everyone in their own organisation, with roles and facility access", async () => {
    const rows = await as(a.userId, (q) => q(`select * from public.list_team($1)`, [a.orgId]));
    expect(rows.map((r) => r.role).sort()).toEqual(["facility_manager", "maintenance_technician", "org_admin", "owner"]);
    expect(rows.find((r) => r.user_id === U.fm)).toMatchObject({ email: "fm@example.test", facility_ids: [a.facilityId], is_you: false });
    expect(rows.find((r) => r.user_id === a.userId)).toMatchObject({ is_you: true });
    expect(rows.some((r) => r.user_id === b.userId)).toBe(false);
    expect((await as(U.admin, (q) => q(`select * from public.list_team($1)`, [a.orgId]))).length).toBe(4);
  });
  it("managers and technicians cannot list the team", async () => {
    for (const u of [U.fm, U.tech]) await expect(as(u, (q) => q(`select * from public.list_team($1)`, [a.orgId]))).rejects.toThrow(/Not authorised/);
  });
  it("another organisation's owner cannot list this team", async () => {
    await expect(as(b.userId, (q) => q(`select * from public.list_team($1)`, [a.orgId]))).rejects.toThrow(/Not authorised/);
  });
  it("an administrator can give a technician a coordinator role, but cannot make owners", async () => {
    await as(U.admin, (q) => q(`select public.set_member_role($1, $2, 'maintenance_coordinator')`, [a.orgId, U.tech]));
    expect((await db.query<{ role: string }>(`select role from public.memberships where user_id = $1`, [U.tech])).rows[0]!.role).toBe("maintenance_coordinator");
    await expect(as(U.admin, (q) => q(`select public.set_member_role($1, $2, 'owner')`, [a.orgId, U.tech]))).rejects.toThrow(/Not authorised/);
  });
  it("anonymous callers cannot call it", async () => {
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select * from public.list_team($1)`, [a.orgId]))).rejects.toThrow();
  });
});
