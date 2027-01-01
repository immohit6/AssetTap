import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, registerSignIn, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let second = "";
const U = {
  fm: "ffffffff-0000-4000-8000-0000000000d1",       // facility manager granted ONLY the first facility
  fmBoth: "ffffffff-0000-4000-8000-0000000000d2",   // facility manager granted both
  viewer: "ffffffff-0000-4000-8000-0000000000d3",   // viewer granted only the first facility
};
beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  const role = (u: string, r: string) => db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, a.orgId, r]);
  await role(U.fm, "facility_manager"); await role(U.fmBoth, "facility_manager"); await role(U.viewer, "viewer");
  const grant = (u: string, fac: string) => db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [u, a.orgId, fac]);
  await grant(U.fm, a.facilityId); await grant(U.fmBoth, a.facilityId); await grant(U.viewer, a.facilityId);
  second = await create("Second Home", "Australia/Perth");
  await grant(U.fmBoth, second);
});
afterAll(async () => { await db.close(); });

const mgr = <T,>(as: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", as, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
async function create(name: string, tz: string, as = a.userId, org = a.orgId) {
  return (await mgr(as, (q) => q(`select public.create_facility($1, $2, $3) as id`, [org, name, tz])))[0]!.id as string;
}
const visible = (as: string) => mgr(as, async (q) => (await q(`select name from public.facilities order by name`)).map((r) => r.name as string));

describe("adding and editing facilities", () => {
  it("an owner or administrator can add one; it is audited and starts with sensible defaults", async () => {
    const id = await create("Third Place", "Australia/Sydney");
    const row = (await db.query<{ name: string; timezone: string; due_rule: string; alerts_enabled: boolean; org_id: string }>(`select name, timezone, due_rule, alerts_enabled, org_id from public.facilities where id = $1`, [id])).rows[0]!;
    // New facilities start on end-of-shift returns with AM/PM/Night shifts (see shift-policy.test.ts for the full set of defaults).
    expect(row).toEqual({ name: "Third Place", timezone: "Australia/Sydney", due_rule: "end_of_shift", alerts_enabled: false, org_id: a.orgId });
    const log = await db.query<{ detail: string; facility_id: string }>(`select detail, facility_id from public.audit_log where action = 'facility_created' and subject_id = $1`, [id]);
    expect(log.rows).toEqual([{ detail: "Third Place, Australia/Sydney", facility_id: id }]);
  });

  it("rejects bad names and time zones with plain messages", async () => {
    await expect(create("", "Australia/Sydney")).rejects.toThrow(/Give the facility a name/);
    await expect(create("x".repeat(121), "Australia/Sydney")).rejects.toThrow(/Give the facility a name/);
    await expect(create("Bad\u0007Name", "Australia/Sydney")).rejects.toThrow(/Give the facility a name/);
    await expect(create("Ok", "Mars/Olympus")).rejects.toThrow(/Unknown time zone/);
  });

  it("facility managers, viewers and other organisations cannot add or edit; anon and service role cannot call it at all", async () => {
    for (const who of [U.fm, U.fmBoth, U.viewer]) {
      await expect(create("Nope", "Australia/Sydney", who)).rejects.toThrow(/Not authorised/);
      await expect(mgr(who, (q) => q(`select public.update_facility($1, 'Nope', 'Australia/Sydney')`, [second]))).rejects.toThrow(/Not authorised/);
    }
    await expect(create("Nope", "Australia/Sydney", f.b.userId, a.orgId)).rejects.toThrow(/Not authorised/);
    await expect(mgr(f.b.userId, (q) => q(`select public.update_facility($1, 'Hijack', 'Australia/Sydney')`, [second]))).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.create_facility($1, 'x', 'Australia/Sydney')`, [a.orgId]))).rejects.toThrow(/permission denied/i);
    await expect(withRole(db, "service_role", null, (tx) => tx.query(`select public.create_facility($1, 'x', 'Australia/Sydney')`, [a.orgId]))).rejects.toThrow(/permission denied/i);
    expect((await db.query<{ name: string }>(`select name from public.facilities where id = $1`, [second])).rows[0]!.name).toBe("Second Home");
  });

  it("renaming and changing the time zone works for an administrator and is audited", async () => {
    const id = await create("Old Name", "Australia/Sydney");
    await mgr(a.userId, (q) => q(`select public.update_facility($1, 'New Name', 'Australia/Adelaide')`, [id]));
    expect((await db.query<{ name: string; timezone: string }>(`select name, timezone from public.facilities where id = $1`, [id])).rows[0]).toEqual({ name: "New Name", timezone: "Australia/Adelaide" });
    expect((await db.query(`select 1 from public.audit_log where action = 'facility_updated' and subject_id = $1`, [id])).rows).toHaveLength(1);
    await expect(mgr(a.userId, (q) => q(`select public.update_facility($1, 'x', 'Nowhere/Land')`, [id]))).rejects.toThrow(/Unknown time zone/);
  });
});

describe("who can see which facility", () => {
  it("owners and administrators see all of their organisation's facilities and nobody else's", async () => {
    const mine = await visible(a.userId);
    expect(mine).toEqual(expect.arrayContaining(["Second Home"]));
    expect(mine.length).toBeGreaterThanOrEqual(2);
    const theirs = await visible(f.b.userId);
    expect(theirs).not.toContain("Second Home");
    expect(theirs.every((n) => !mine.includes(n) || n === mine.find((m) => m === n))).toBe(true);
  });
  it("a facility manager or viewer sees only the facilities they were granted", async () => {
    expect(await visible(U.fm)).toHaveLength(1);
    expect(await visible(U.viewer)).toHaveLength(1);
    expect(await visible(U.fmBoth)).toHaveLength(2);
    const only = await mgr(U.fm, (q) => q(`select id from public.facilities`));
    expect(only.map((r) => r.id)).toEqual([a.facilityId]);
  });
  it("equipment and staff of a facility you were not granted are invisible, and you cannot act on them", async () => {
    await mgr(a.userId, (q) => q(`select public.create_asset($1, 'Second phone', 'Phone')`, [second]));
    const asset = (await db.query<{ id: string }>(`select id from public.assets where facility_id = $1 and name = 'Second phone'`, [second])).rows[0]!.id;
    expect(await mgr(U.fm, (q) => q(`select id from public.assets where id = $1`, [asset]))).toHaveLength(0);
    expect(await mgr(U.fmBoth, (q) => q(`select id from public.assets where id = $1`, [asset]))).toHaveLength(1);
    await expect(mgr(U.fm, (q) => q(`select public.manager_asset_action($1, 'retire', null)`, [asset]))).rejects.toThrow(/Not authorised/);
    await expect(mgr(U.fm, (q) => q(`select public.create_asset($1, 'Sneaky', '')`, [second]))).rejects.toThrow(/Not authorised/);
  });
});

describe("one person working at two facilities", () => {
  const alex = () => a.staff[0]!;
  it("one Employee ID and one PIN work at both; the new facility gets its own staff row; it is audited", async () => {
    const staffId = alex().id;
    const newRow = (await mgr(a.userId, (q) => q(`select public.assign_staff_to_facility($1, $2) as id`, [staffId, second])))[0]!.id as string;
    const same = await db.query<{ person_id: string; display_name: string; active: boolean }>(`select person_id, display_name, active from public.staff where id in ($1, $2) order by facility_id`, [staffId, newRow]);
    expect(new Set(same.rows.map((r) => r.person_id)).size).toBe(1);
    expect(same.rows.every((r) => r.active && r.display_name === alex().name)).toBe(true);
    expect((await db.query<{ detail: string; facility_id: string }>(`select detail, facility_id from public.audit_log where action = 'staff_assigned' and subject_id = $1`, [newRow])).rows)
      .toEqual([{ detail: alex().name, facility_id: second }]);
    // the same PIN now collects an item at the second facility
    registerSignIn(second, alex().pin, a.orgId, alex().ref);
    const asset = (await db.query<{ id: string; qr_token: string }>(`select id, qr_token from public.assets where facility_id = $1 limit 1`, [second])).rows[0]!;
    expect(await act(db, { action: "collect", pin: alex().pin, facilityId: second, qr: asset.qr_token, key: newKey() })).toMatchObject({ ok: true });
  });

  it("someone who was not assigned cannot sign in at the other facility, even with a valid PIN for the first", async () => {
    const sam = a.staff[1]!;
    registerSignIn(second, sam.pin, a.orgId, sam.ref);
    const asset = (await db.query<{ qr_token: string }>(`select qr_token from public.assets where facility_id = $1 limit 1`, [second])).rows[0]!;
    expect(await act(db, { action: "lookup", pin: sam.pin, facilityId: second, qr: asset.qr_token })).toMatchObject({ ok: false, code: "invalid_pin" });
  });

  it("is refused twice, for an inactive person, across organisations, and without rights at both facilities", async () => {
    const jo = a.staff[2]!;
    await expect(mgr(a.userId, (q) => q(`select public.assign_staff_to_facility($1, $2)`, [alex().id, second]))).rejects.toThrow(/already works at this facility/);
    await db.query(`update public.staff set active = false where id = $1`, [jo.id]);
    await expect(mgr(a.userId, (q) => q(`select public.assign_staff_to_facility($1, $2)`, [jo.id, second]))).rejects.toThrow(/Reactivate this person/);
    await db.query(`update public.staff set active = true where id = $1`, [jo.id]);
    const otherOrgFacility = f.b.facilityId;
    await expect(mgr(a.userId, (q) => q(`select public.assign_staff_to_facility($1, $2)`, [jo.id, otherOrgFacility]))).rejects.toThrow(/Not authorised/);
    await expect(mgr(f.b.userId, (q) => q(`select public.assign_staff_to_facility($1, $2)`, [jo.id, second]))).rejects.toThrow(/Not authorised/);
    await expect(mgr(U.fm, (q) => q(`select public.assign_staff_to_facility($1, $2)`, [jo.id, second]))).rejects.toThrow(/Not authorised/);   // granted only the first
    await mgr(U.fmBoth, (q) => q(`select public.assign_staff_to_facility($1, $2)`, [jo.id, second]));                                         // granted both: allowed
  });
});
