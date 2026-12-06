import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, makeKiosk, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
let fac2 = "";
const U = {
  admin: "eeeeeeee-0000-4000-8000-0000000000e1",
  fmBoth: "eeeeeeee-0000-4000-8000-0000000000e2",
  fmOne: "eeeeeeee-0000-4000-8000-0000000000e3",
  viewer: "eeeeeeee-0000-4000-8000-0000000000e4",
};
const as = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const newAsset = async (name: string, facility = () => a.facilityId) =>
  (await as(a.userId, (q) => q(`select public.create_asset($1, $2, 'Phone') as r`, [facility(), name])))[0]!.r as { id: string; short_code: string };
const row = async (id: string) => (await db.query<{ status: string; facility_id: string; name: string; qr_token: string }>(`select status, facility_id, name, qr_token from public.assets where id = $1`, [id])).rows[0]!;
const eventNotes = async (id: string) => (await db.query<{ type: string; note: string | null }>(`select type, note from public.asset_events where asset_id = $1 order by created_at, id`, [id])).rows;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  fac2 = (await as(a.userId, (q) => q(`select public.create_facility($1, 'Second Site', 'Australia/Perth') as id`, [a.orgId])))[0]!.id as string;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  const role = (u: string, r: string) => db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, a.orgId, r]);
  await role(U.admin, "org_admin"); await role(U.fmBoth, "facility_manager"); await role(U.fmOne, "facility_manager"); await role(U.viewer, "viewer");
  const grant = (u: string, fac: string) => db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [u, a.orgId, fac]);
  await grant(U.fmBoth, a.facilityId); await grant(U.fmBoth, fac2); await grant(U.fmOne, a.facilityId); await grant(U.viewer, a.facilityId);
});
afterAll(async () => { await db.close(); });

describe("moving an item to another facility", () => {
  it("retires it at the old facility, creates a new one at the destination, and keeps both histories", async () => {
    const old = await newAsset("Move me");
    const r = (await as(U.fmBoth, (q) => q(`select public.move_asset($1, $2) as r`, [old.id, fac2])))[0]!.r as { id: string; short_code: string; facility_id: string };
    expect(r.facility_id).toBe(fac2);
    const before = await row(old.id);
    expect(before).toMatchObject({ status: "retired", facility_id: a.facilityId, name: "Move me" });
    const fresh = await row(r.id);
    expect(fresh).toMatchObject({ status: "available", facility_id: fac2, name: "Move me" });
    expect(fresh.qr_token).not.toBe(before.qr_token);
    expect((await eventNotes(old.id)).map((e) => [e.type, e.note])).toEqual([["created", null], ["retired", "Moved to Second Site"]]);
    expect((await eventNotes(r.id)).map((e) => [e.type, e.note])).toEqual([["created", expect.stringMatching(/^Moved in from /)]]);
    const log = (await db.query<{ action: string; detail: string }>(`select action, detail from public.audit_log where action = 'asset_moved'`)).rows;
    expect(log).toEqual([{ action: "asset_moved", detail: "To Second Site" }]);
  });
  it("the old label no longer works for collecting", async () => {
    const old = await newAsset("Old label");
    const qr = (await row(old.id)).qr_token;
    await as(a.userId, (q) => q(`select public.move_asset($1, $2)`, [old.id, fac2]));
    const res = await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr });
    expect(res.ok).toBe(false);
  });
  it("pauses the old item's inspection plans", async () => {
    const x = await newAsset("With plan");
    await as(a.userId, (q) => q(`select public.create_maintenance_plan($1, 'Battery', 30, '["ok"]'::jsonb, false, null)`, [x.id]));
    await as(a.userId, (q) => q(`select public.move_asset($1, $2)`, [x.id, fac2]));
    expect((await db.query<{ active: boolean }>(`select active from public.maintenance_plans where asset_id = $1`, [x.id])).rows).toEqual([{ active: false }]);
  });
  it("is refused for an item that is out, faulty, or in the same facility", async () => {
    const out = a.assets[0]!;
    expect((await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: out.qr })).ok).toBe(true);
    await expect(as(a.userId, (q) => q(`select public.move_asset($1, $2)`, [out.id, fac2]))).rejects.toThrow(/Only an available item/);
    await act(db, { action: "return", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: out.qr });
    const bad = a.assets[1]!;
    expect((await act(db, { action: "report_fault", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: bad.qr, note: "cracked" })).ok).toBe(true);
    await expect(as(a.userId, (q) => q(`select public.move_asset($1, $2)`, [bad.id, fac2]))).rejects.toThrow(/Only an available item/);
    await expect(as(a.userId, (q) => q(`select public.move_asset($1, $2)`, [out.id, a.facilityId]))).rejects.toThrow(/different facility/);
  });
  it("needs rights at both facilities and the same organisation", async () => {
    const x = await newAsset("Rights");
    await expect(as(U.fmOne, (q) => q(`select public.move_asset($1, $2)`, [x.id, fac2]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.viewer, (q) => q(`select public.move_asset($1, $2)`, [x.id, fac2]))).rejects.toThrow(/Not authorised/);
    await expect(as(b.userId, (q) => q(`select public.move_asset($1, $2)`, [x.id, fac2]))).rejects.toThrow(/Not authorised/);
    await expect(as(a.userId, (q) => q(`select public.move_asset($1, $2)`, [x.id, b.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.move_asset($1, $2)`, [x.id, fac2]))).rejects.toThrow(/permission denied/i);
    expect((await row(x.id)).status).toBe("available");
  });
});

describe("archiving a facility", () => {
  it("is refused for the wrong role, the wrong name, the last facility, and while something is out", async () => {
    await expect(as(U.fmBoth, (q) => q(`select public.archive_facility($1, 'Sunrise Lodge')`, [a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.viewer, (q) => q(`select public.archive_facility($1, 'x')`, [a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(as(b.userId, (q) => q(`select public.archive_facility($1, 'x')`, [a.facilityId]))).rejects.toThrow(/Not authorised/);
    const name = (await db.query<{ name: string }>(`select name from public.facilities where id = $1`, [a.facilityId])).rows[0]!.name;
    await expect(as(U.admin, (q) => q(`select public.archive_facility($1, 'wrong name')`, [a.facilityId]))).rejects.toThrow(/exactly/);
    const bName = (await db.query<{ name: string }>(`select name from public.facilities where id = $1`, [b.facilityId])).rows[0]!.name;
    await expect(as(b.userId, (q) => q(`select public.archive_facility($1, $2)`, [b.facilityId, bName]))).rejects.toThrow(/last active facility/);
    const x = a.assets[2]!;
    expect((await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: x.qr })).ok).toBe(true);
    await expect(as(U.admin, (q) => q(`select public.archive_facility($1, $2)`, [a.facilityId, name]))).rejects.toThrow(/still checked out/);
    await act(db, { action: "return", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: x.qr });
  });
  it("an administrator can archive: items retired, tablets off, staff deactivated, plans paused, history kept, hidden from the overview", async () => {
    const name = (await db.query<{ name: string }>(`select name from public.facilities where id = $1`, [a.facilityId])).rows[0]!.name;
    await makeKiosk(db, a, "9");
    const eventsBefore = Number((await db.query<{ n: string }>(`select count(*) n from public.asset_events where facility_id = $1`, [a.facilityId])).rows[0]!.n);
    await as(U.admin, (q) => q(`select public.archive_facility($1, $2)`, [a.facilityId, name]));
    const q1 = async (sql: string) => Number((await db.query<{ n: string }>(sql, [a.facilityId])).rows[0]!.n);
    expect(await q1(`select count(*) n from public.assets where facility_id = $1 and status <> 'retired'`)).toBe(0);
    expect(await q1(`select count(*) n from public.kiosks where facility_id = $1 and revoked_at is null`)).toBe(0);
    expect(await q1(`select count(*) n from public.staff where facility_id = $1 and active`)).toBe(0);
    expect(await q1(`select count(*) n from public.maintenance_plans where facility_id = $1 and active`)).toBe(0);
    expect(await q1(`select count(*) n from public.asset_events where facility_id = $1`)).toBeGreaterThanOrEqual(eventsBefore);
    expect((await db.query<{ archived_at: Date | null }>(`select archived_at from public.facilities where id = $1`, [a.facilityId])).rows[0]!.archived_at).not.toBeNull();
    const ov = (await as(a.userId, (q) => q(`select public.org_overview($1) as o`, [a.orgId])))[0]!.o as { facility_id: string }[];
    expect(ov.map((x) => x.facility_id)).toEqual([fac2]);
    expect((await db.query<{ action: string }>(`select action from public.audit_log where action = 'facility_archived'`)).rows).toHaveLength(1);
  });
  it("nothing new can be added to it, staff cannot collect there, and it cannot be archived twice", async () => {
    await expect(as(a.userId, (q) => q(`select public.create_asset($1, 'Late', '')`, [a.facilityId]))).rejects.toThrow(/archived/);
    await expect(db.query(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, 'x', public._new_short_code($2), public._new_qr_token())`, [a.orgId, a.facilityId])).rejects.toThrow(/archived/);
    const res = await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr });
    expect(res.ok).toBe(false);
    const other = await newAsset("To archived", () => fac2);
    await expect(as(a.userId, (q) => q(`select public.move_asset($1, $2)`, [other.id, a.facilityId]))).rejects.toThrow(/archived/);
    const name = (await db.query<{ name: string }>(`select name from public.facilities where id = $1`, [a.facilityId])).rows[0]!.name;
    await expect(as(a.userId, (q) => q(`select public.archive_facility($1, $2)`, [a.facilityId, name]))).rejects.toThrow(/already archived/);
  });
  it("archived facilities no longer count towards the plan's facility limit", async () => {
    const s = (await as(a.userId, (q) => q(`select public.get_billing_summary($1) as s`, [a.orgId])))[0]!.s as { usage: { facilities: number } };
    expect(s.usage.facilities).toBe(1);
  });
});
