/** Migration 20270117000300 (audit findings 11 and 12): refused shift choices and manager-approved double shifts, through the real staff action. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite; let f: Fixtures; let a: Org; let b: Org;
const manager = <T,>(user: string, fn: (q: (s: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Record<string, unknown>[]));
const pairs = async () => (await db.query<{ p: unknown }>(`select double_shift_pairs p from public.facilities where id = $1`, [a.facilityId])).rows[0]!.p;
const openCount = async () => (await db.query<{ n: number }>(`select count(*)::int n from public.custody where facility_id = $1 and returned_at is null`, [a.facilityId])).rows[0]!.n;
const collect = (i: number, shift: string | null) => act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[i]!.qr, key: newKey(), shift });

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.facilities set due_rule = 'end_of_shift', timezone = 'UTC', out_of_shift_policy = 'block' where id = $1`, [a.facilityId]);
  await db.query(`delete from public.shifts where facility_id = $1`, [a.facilityId]);
  await db.query(`insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) values ($1, $2, 'Round', '00:00', '23:59'), ($1, $2, 'Other', '00:00', '23:59')`, [a.orgId, a.facilityId]);
  await db.query(`update public.facilities set double_shift_pairs = '[]'::jsonb where id = $1`, [a.facilityId]);
});
afterAll(async () => { await db.close(); });

describe("a refused shift choice records nothing and says so plainly (finding 12)", () => {
  it("an unknown or not-running shift is refused with a plain message; the item stays available", async () => {
    const r = await collect(0, "Nope");
    expect(r).toMatchObject({ ok: false, code: "shift_unavailable" });
    expect(String(r.message)).toMatch(/choose your shift again/);
    expect(String(r.message)).not.toMatch(/exception|sql|AT10/i);
    expect(await openCount()).toBe(0);
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [a.assets[0]!.id])).rows[0]!.status).toBe("available");
  });
  it("the same item can then be collected with a valid choice", async () => {
    expect(await collect(0, "Round")).toMatchObject({ ok: true });
    expect(await openCount()).toBe(1);
  });
});

describe("double shifts need a manager-approved pair (finding 11)", () => {
  it("a double shift that was never approved is refused and nothing is recorded", async () => {
    const r = await collect(1, "Round|double");
    expect(r).toMatchObject({ ok: false, code: "double_shift_not_allowed" });
    expect(await openCount()).toBe(1);
  });
  it("a manager approves the pair, and then the same request works with a later deadline", async () => {
    await manager(a.userId, (q) => q(`select public.set_facility_double_shifts($1, '[["Round","Other"]]'::jsonb)`, [a.facilityId]));
    expect(await pairs()).toEqual([["Round", "Other"]]);
    const r = await collect(1, "Round|double");
    expect(r).toMatchObject({ ok: true });
    const hrs = (await db.query<{ h: number }>(`select extract(epoch from (due_at - checked_out_at)) / 3600 as h from public.custody where asset_id = $1 and returned_at is null`, [a.assets[1]!.id])).rows[0]!.h;
    expect(Number(hrs)).toBeGreaterThan(24);   // the end of the NEXT shift, a day later
  });
  it("returns still work after all of this", async () => {
    expect(await act(db, { action: "return", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[1]!.qr, key: newKey() })).toMatchObject({ ok: true });
  });
});

describe("approving double shifts (manager function)", () => {
  it("refuses bad lists, shifts that do not exist, repeats, and more than 12", async () => {
    const set = (p: unknown, user = a.userId, fac = a.facilityId) => manager(user, (q) => q(`select public.set_facility_double_shifts($1, $2::jsonb)`, [fac, JSON.stringify(p)]));
    await expect(set({ not: "a list" })).rejects.toThrow(/at most 12/);
    await expect(set([["Round"]])).rejects.toThrow(/two shift names/);
    await expect(set([["Round", "Round"]])).rejects.toThrow(/two different shifts/);
    await expect(set([["Round", "Ghost"]])).rejects.toThrow(/shifts of this facility/);
    await expect(set([["Round", "Other"], ["Round", "Other"]])).rejects.toThrow(/listed once/);
    await expect(set(Array.from({ length: 13 }, () => ["Round", "Other"]))).rejects.toThrow(/at most 12/);
    expect(await pairs()).toEqual([["Round", "Other"]]);   // none of the refused calls changed anything
  });
  it("another organisation's manager cannot change this facility, and the change is audited", async () => {
    await expect(manager(b.userId, (q) => q(`select public.set_facility_double_shifts($1, '[]'::jsonb)`, [a.facilityId]))).rejects.toThrow();
    expect(await pairs()).toEqual([["Round", "Other"]]);
    expect((await db.query(`select 1 from public.audit_log where action = 'facility_rules_changed' and detail like 'double shifts:%' and facility_id = $1`, [a.facilityId])).rows.length).toBeGreaterThan(0);
  });
  it("staff and signed-out visitors cannot call it", async () => {
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.set_facility_double_shifts($1, '[]'::jsonb)`, [a.facilityId]))).rejects.toThrow();
    await expect(withRole(db, "service_role", null, (tx) => tx.query(`select public.set_facility_double_shifts($1, '[]'::jsonb)`, [a.facilityId]))).rejects.toThrow();
  });
});
