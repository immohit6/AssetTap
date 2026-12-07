/** Stage 7 part 2 (migration 20270107000200): organisation-wide operations totals. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures; let fac2 = "";
const MGR = "eeeeeeee-0000-4000-8000-0000000000e2";
const totals = (user: string, org: string, from = "2027-03-01", to = "2027-03-31") =>
  withRole(db, "authenticated", user, async (tx) => (await tx.query<{ r: { facility_id: string; name: string; report: Record<string, Record<string, number>> }[] }>(
    `select public.org_operations_totals($1, $2::date, $3::date) as r`, [org, from, to])).rows[0]!.r);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  const r = await withRole(db, "authenticated", f.a.userId, async (tx) => (await tx.query<{ id: string }>(`select public.create_facility($1, 'Second site', 'Australia/Perth') as id`, [f.a.orgId])).rows[0]!.id).catch(() => null);
  if (r) {
    fac2 = r;
    await withRole(db, "authenticated", f.a.userId, async (tx) => { for (const n of ["P1", "P2"]) await tx.query(`select public.create_asset($1, $2, 'Test')`, [fac2, n]); });
  }
  await db.query(`insert into auth.users (id, email) values ($1, 'mgr@example.test')`, [MGR]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'facility_manager')`, [MGR, f.a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [MGR, f.a.orgId, f.a.facilityId]);
  await db.exec(`set session_replication_role = replica`);
  for (const [fid, i, at] of [[f.a.facilityId, 0, "2027-03-10T10:00:00Z"], [f.a.facilityId, 1, "2027-03-11T10:00:00Z"], [f.b.facilityId, 0, "2027-03-10T10:00:00Z"]] as const) {
    const org = fid === f.a.facilityId ? f.a : f.b;
    await db.query(`insert into public.jobs (org_id, facility_id, asset_id, kind, title, status, created_at) values ($1, $2, $3, 'repair', 'Fix', 'open', $4)`, [org.orgId, fid, org.assets[i]!.id, at]);
  }
  if (fac2) {
    const assets = (await db.query<{ id: string }>(`select id from public.assets where facility_id = $1`, [fac2])).rows;
    for (const [i, at] of [[0, "2027-03-31T15:00:00Z"], [1, "2027-03-31T17:00:00Z"]] as const)
      await db.query(`insert into public.jobs (org_id, facility_id, asset_id, kind, title, status, created_at) values ($1, $2, $3, 'repair', 'Fix', 'open', $4)`, [f.a.orgId, fac2, assets[i]!.id, at]);
  }
  await db.exec(`set session_replication_role = origin`);
});
afterAll(async () => { await db.close(); });

describe("organisation-wide totals", () => {
  it("lets the owner see each of their facilities and only theirs", async () => {
    const rows = await totals(f.a.userId, f.a.orgId);
    expect(rows.map((x) => x.facility_id)).toContain(f.a.facilityId);
    expect(rows.map((x) => x.facility_id)).not.toContain(f.b.facilityId);
    expect(rows.find((x) => x.facility_id === f.a.facilityId)!.report.jobs!.opened).toBe(2);
  });
  it("is closed to a facility manager, a stranger and the signed-out", async () => {
    await expect(totals(MGR, f.a.orgId)).rejects.toThrow(/Not authorised/);
    await expect(totals(f.b.userId, f.a.orgId)).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.org_operations_totals($1, '2027-03-01', '2027-03-31')`, [f.a.orgId]))).rejects.toThrow();
  });
  it("rejects a backwards or over-long range", async () => {
    await expect(totals(f.a.userId, f.a.orgId, "2027-03-31", "2027-03-01")).rejects.toThrow(/up to 400 days/);
    await expect(totals(f.a.userId, f.a.orgId, "2025-01-01", "2027-03-31")).rejects.toThrow(/up to 400 days/);
  });
  it("uses each facility's own time zone for the day boundaries", async () => {
    expect(fac2).not.toBe("");
    const rows = await totals(f.a.userId, f.a.orgId);
    // 15:00 UTC on 31 March is 23:00 in Perth (inside March); 17:00 UTC is 1 April in Perth (outside)
    expect(rows.find((x) => x.facility_id === fac2)!.report.jobs!.opened).toBe(1);
  });
  it("carries no names of people", async () => {
    const text = JSON.stringify(await totals(f.a.userId, f.a.orgId));
    for (const s of f.a.staff) expect(text).not.toContain(s.name);
  });
});
