import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, withRole, type Fixtures, type Org } from "./helpers";

/**
 * Commercial launch programme, P0: shift policy completion.
 * New facilities default to end-of-shift returns with AM/PM/Night shifts; collecting 15 minutes early is allowed; nothing silently
 * falls back to fixed hours; the policy is explicit, audited and manager-only; existing facilities keep their behaviour.
 */
let db: PGlite; let f: Fixtures; let a: Org; let b: Org;
const NEW_USER = "cccccccc-0000-4000-8000-0000000000c1";
let fresh: { orgId: string; facilityId: string };

const manager = <T,>(user: string, fn: (q: (s: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Record<string, unknown>[]));
const facilityRow = async (id: string) => (await db.query<Record<string, unknown>>(`select due_rule, early_collect_minutes, out_of_shift_policy, grace_minutes, overdue_hours from public.facilities where id = $1`, [id])).rows[0]!;
const shiftsOf = async (id: string) => (await db.query<{ name: string; s: string; e: string }>(`select name, to_char(starts_at, 'HH24:MI') s, to_char(ends_at, 'HH24:MI') e from public.shifts where facility_id = $1 order by starts_at`, [id])).rows;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.facilities set timezone = 'UTC' where id = $1`, [a.facilityId]);
  // A brand-new customer, through the real sign-up function (not the test helper's old-style setup).
  await db.query(`insert into auth.users (id, email) values ($1, 'fresh@example.test')`, [NEW_USER]);
  const r = await manager(NEW_USER, (q) => q(`select public.create_organization_with_facility('Fresh Org', 'Fresh Site', 'Australia/Sydney', 12) as r`));
  const j = r[0]!.r as { org_id: string; facility_id: string };
  fresh = { orgId: j.org_id, facilityId: j.facility_id };
}, 60_000);
afterAll(async () => { await db.close(); });

describe("defaults for facilities the product creates", () => {
  it("sign-up gives end-of-shift returns, AM/PM/Night, 15 minutes early collection, zero grace, and blocks out-of-shift collection", async () => {
    expect(await facilityRow(fresh.facilityId)).toMatchObject({ due_rule: "end_of_shift", early_collect_minutes: 15, out_of_shift_policy: "block", grace_minutes: 0 });
    expect(await shiftsOf(fresh.facilityId)).toEqual([
      { name: "AM", s: "07:00", e: "15:15" }, { name: "PM", s: "15:00", e: "23:15" }, { name: "Night", s: "23:00", e: "07:15" },
    ]);
  });
  it("'add a facility' gets the same defaults, and a second facility is separate", async () => {
    const id = (await manager(f.a.userId, (q) => q(`select public.create_facility($1, 'Annexe', 'Australia/Perth') as id`, [a.orgId])))[0]!.id as string;
    expect(await facilityRow(id)).toMatchObject({ due_rule: "end_of_shift", early_collect_minutes: 15, out_of_shift_policy: "block" });
    expect((await shiftsOf(id)).map((s) => s.name)).toEqual(["AM", "PM", "Night"]);
    expect((await shiftsOf(a.facilityId)).map((s) => s.name)).not.toContain("Night");   // the existing facility's own shifts are untouched
  });
  it("an existing facility keeps exactly what it had (fixed hours, no early allowance, explicit fixed-hours policy)", async () => {
    expect(await facilityRow(a.facilityId)).toMatchObject({ due_rule: "hours", early_collect_minutes: 0, out_of_shift_policy: "fixed_hours", overdue_hours: 12 });
  });
});

describe("early collection and shift choice", () => {
  const resolve = async (iso: string, choice: string | null = null) =>
    (await db.query<{ shift_name: string; due_at: Date }>(`select shift_name, due_at from public._resolve_shift($1, $2::timestamptz, $3)`, [fresh.facilityId, iso, choice])).rows[0];
  const at = async (iso: string, choice: string | null = null) => { const r = await resolve(iso, choice); return r && { shift: r.shift_name, due: r.due_at.toISOString() }; };
  beforeAll(async () => { await db.query(`update public.facilities set timezone = 'UTC' where id = $1`, [fresh.facilityId]); });

  it("with no shift running, collecting up to 15 minutes before a shift starts belongs to that shift", async () => {
    await db.query(`delete from public.shifts where facility_id = $1 and name in ('PM', 'Night')`, [fresh.facilityId]);   // leave AM only: a gap exists before 07:00 and after 15:15
    await db.query(`insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) values ($1, $2, 'Late', '16:00', '23:00')`, [fresh.orgId, fresh.facilityId]);
    expect(await at("2026-06-10T06:50:00Z")).toEqual({ shift: "AM", due: "2026-06-10T15:15:00.000Z" });
    expect(await at("2026-06-10T06:45:00Z")).toEqual({ shift: "AM", due: "2026-06-10T15:15:00.000Z" });   // exactly 15 minutes early
    expect(await at("2026-06-10T06:44:00Z")).toBeUndefined();                                              // 16 minutes early: nothing
    expect(await at("2026-06-10T15:30:00Z")).toBeUndefined();                                              // the gap between shifts
    expect(await at("2026-06-10T15:50:00Z")).toEqual({ shift: "Late", due: "2026-06-10T23:00:00.000Z" });
  });
  it("during a handover the person may choose the shift that starts within the allowance, but not one further ahead", async () => {
    await db.query(`delete from public.shifts where facility_id = $1`, [fresh.facilityId]);
    await db.query(`insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) values ($1, $2, 'AM', '07:00', '15:15'), ($1, $2, 'PM', '15:00', '23:15'), ($1, $2, 'Night', '23:00', '07:15')`, [fresh.orgId, fresh.facilityId]);
    expect(await at("2026-06-10T14:50:00Z")).toEqual({ shift: "AM", due: "2026-06-10T15:15:00.000Z" });            // the running shift is the default
    expect(await at("2026-06-10T14:50:00Z", "PM")).toEqual({ shift: "PM", due: "2026-06-10T23:15:00.000Z" });     // 10 minutes early: allowed
    expect(await at("2026-06-10T14:40:00Z", "PM")).toEqual({ shift: "AM", due: "2026-06-10T15:15:00.000Z" });     // 20 minutes early: ignored
    expect(await at("2026-06-10T09:00:00Z", "Night")).toEqual({ shift: "AM", due: "2026-06-10T15:15:00.000Z" });  // hours ahead: ignored
    expect(await at("2026-06-10T22:50:00Z", "Night")).toEqual({ shift: "Night", due: "2026-06-11T07:15:00.000Z" });
  });
  it("the staff choice list offers the shift about to start, flagged as starting soon", async () => {
    const o = (await db.query<{ o: { name: string; starting_soon: boolean }[] }>(`select public._shift_options($1, '2026-06-10T14:50:00Z'::timestamptz) as o`, [fresh.facilityId])).rows[0]!.o;
    expect(o.map((x) => [x.name, x.starting_soon])).toEqual([["AM", false], ["PM", true]]);
    expect((await db.query<{ o: unknown[] }>(`select public._shift_options($1, '2026-06-10T10:00:00Z'::timestamptz) as o`, [fresh.facilityId])).rows[0]!.o).toEqual([]);   // no choice to make
  });
  it("a double shift still ends at the following shift, and daylight saving is respected (Sydney, Sunday 4 Oct 2026)", async () => {
    await db.query(`update public.facilities set timezone = 'Australia/Sydney' where id = $1`, [fresh.facilityId]);
    // Sat 22:50 AEST = 12:50Z; Night starts 23:00 AEST: choose it early. It ends Sunday 07:15 AEDT = Sat 20:15Z (only 7h25m of real time).
    expect(await at("2026-10-03T12:50:00Z", "Night")).toEqual({ shift: "Night", due: "2026-10-03T20:15:00.000Z" });
    expect(await at("2026-10-03T12:50:00Z", "Night|double")).toMatchObject({ shift: "Night" });
    await db.query(`update public.facilities set timezone = 'UTC' where id = $1`, [fresh.facilityId]);
  });
});

describe("no silent fixed-hours fallback", () => {
  // Collect for real, as staff do. The shift is placed so that nothing is running now and nothing starts within 15 minutes.
  const place = async (policy: "block" | "fixed_hours") => {
    const far = (await db.query<{ s: string; e: string }>(`select to_char((now() at time zone 'UTC') + interval '3 hours', 'HH24:MI') s, to_char((now() at time zone 'UTC') + interval '4 hours', 'HH24:MI') e`)).rows[0]!;
    await db.query(`update public.facilities set due_rule = 'end_of_shift', timezone = 'UTC', early_collect_minutes = 15, out_of_shift_policy = $2, overdue_hours = 12 where id = $1`, [a.facilityId, policy]);
    await db.query(`delete from public.shifts where facility_id = $1`, [a.facilityId]);
    await db.query(`insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) values ($1, $2, 'Later', $3, $4)`, [a.orgId, a.facilityId, far.s, far.e]);
  };
  const collect = (i: number) => act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[i]!.qr, key: newKey() });
  const openCount = async () => (await db.query<{ n: number }>(`select count(*)::int n from public.custody where facility_id = $1 and returned_at is null`, [a.facilityId])).rows[0]!.n;

  it("'block': a collection outside every shift is refused in plain words and nothing is recorded", async () => {
    await place("block");
    const r = await collect(0);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("no_shift_running");
    expect(r.message).toMatch(/No shift is running/);
    expect(r.message).not.toMatch(/exception|sql|AT101/i);
    expect(await openCount()).toBe(0);
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [a.assets[0]!.id])).rows[0]!.status).toBe("available");
  });
  it("'fixed_hours' is an explicit, manager-set exception: the due time is then the fixed number of hours", async () => {
    await place("fixed_hours");
    const r = await collect(0);
    expect(r.ok).toBe(true);
    const row = (await db.query<{ hrs: number; shift_name: string | null }>(`select round(extract(epoch from (due_at - checked_out_at)) / 3600)::int hrs, shift_name from public.custody where asset_id = $1 and returned_at is null`, [a.assets[0]!.id])).rows[0]!;
    expect(row.hrs).toBe(12);
    expect(row.shift_name).toBeNull();
  });
  it("returns always work, even when collecting is blocked", async () => {
    await place("block");
    expect(await openCount()).toBe(1);
    const r = await act(db, { action: "return", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr, key: newKey() });
    expect(r.ok).toBe(true);
    expect(await openCount()).toBe(0);
  });
  it("a collection inside a shift gets that shift's end as its deadline, and the same instant drives the overdue status", async () => {
    await db.query(`update public.facilities set grace_minutes = 10 where id = $1`, [a.facilityId]);
    await db.query(`delete from public.shifts where facility_id = $1`, [a.facilityId]);
    await db.query(`insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) values ($1, $2, 'Round', '00:00', '23:59')`, [a.orgId, a.facilityId]);
    const r = await collect(1);
    expect(r.ok).toBe(true);
    const c = (await db.query<{ due_at: Date; checked_out_at: Date }>(`select due_at, checked_out_at from public.custody where asset_id = $1 and returned_at is null`, [a.assets[1]!.id])).rows[0]!;
    expect(c.due_at.toISOString().slice(11, 16)).toBe("23:59");
    const status = (p: Date) => db.query<{ s: string }>(`select public.asset_display_status('checked_out', $1, $2, 12, 10, $3::timestamptz) as s`, [c.due_at, c.checked_out_at, p]);
    expect((await status(new Date(c.due_at.getTime() + 9 * 60_000))).rows[0]!.s).toBe("checked_out");     // inside the 10 minute grace
    expect((await status(new Date(c.due_at.getTime() + 11 * 60_000))).rows[0]!.s).toBe("overdue");
    await db.query(`update public.facilities set grace_minutes = 0 where id = $1`, [a.facilityId]);
  });
});

describe("who may change the policy, and how", () => {
  it("a manager can set it, it is audited, and bad values are refused", async () => {
    await manager(f.a.userId, (q) => q(`select public.set_facility_shift_policy($1, 10, 'block')`, [a.facilityId]));
    expect(await facilityRow(a.facilityId)).toMatchObject({ early_collect_minutes: 10, out_of_shift_policy: "block" });
    const audit = (await db.query<{ detail: string }>(`select detail from public.audit_log where facility_id = $1 and action = 'facility_rules_changed' order by created_at desc limit 1`, [a.facilityId])).rows[0]!;
    expect(audit.detail).toMatch(/early collection 10 min, outside shifts: block/);
    await expect(manager(f.a.userId, (q) => q(`select public.set_facility_shift_policy($1, 61, 'block')`, [a.facilityId]))).rejects.toThrow(/between 0 and 60/);
    await expect(manager(f.a.userId, (q) => q(`select public.set_facility_shift_policy($1, 10, 'anything')`, [a.facilityId]))).rejects.toThrow(/Unknown out-of-shift rule/);
  });
  it("another organisation's manager, and a signed-out caller, cannot change it", async () => {
    await expect(manager(f.b.userId, (q) => q(`select public.set_facility_shift_policy($1, 0, 'fixed_hours')`, [a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.set_facility_shift_policy($1, 0, 'fixed_hours')`, [a.facilityId]))).rejects.toThrow(/permission denied|Not authorised/);
    expect(await facilityRow(a.facilityId)).toMatchObject({ early_collect_minutes: 10, out_of_shift_policy: "block" });
  });
  it("hours are optional with end-of-shift (the saved value is kept) and still required with fixed hours", async () => {
    const shifts = JSON.stringify([{ name: "AM", start: "07:00", end: "15:15" }]);
    await manager(f.a.userId, (q) => q(`select public.set_facility_rules($1, 'end_of_shift', null, 0, $2::jsonb)`, [a.facilityId, shifts]));
    expect(await facilityRow(a.facilityId)).toMatchObject({ due_rule: "end_of_shift", overdue_hours: 12 });
    await expect(manager(f.a.userId, (q) => q(`select public.set_facility_rules($1, 'hours', null, 0, '[]'::jsonb)`, [a.facilityId]))).rejects.toThrow(/Hours must be between 1 and 720/);
    await manager(f.a.userId, (q) => q(`select public.set_facility_rules($1, 'hours', 8, 0, '[]'::jsonb)`, [a.facilityId]));
    expect(await facilityRow(a.facilityId)).toMatchObject({ due_rule: "hours", overdue_hours: 8 });
  });
  it("the policy functions are not callable by staff-facing or anonymous roles directly", async () => {
    await expect(withRole(db, "service_role", null, (tx) => tx.query(`select public._apply_new_facility_defaults($1)`, [a.facilityId]))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select public._compute_due_at($1, now())`, [a.facilityId]))).rejects.toThrow(/permission denied/);
    expect(b.orgId).not.toBe(a.orgId);
  });
});
