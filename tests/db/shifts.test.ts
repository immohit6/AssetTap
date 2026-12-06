import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, bootstrapSql, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

const SHIFTS = [{ name: "Day", start: "07:00", end: "15:00" }, { name: "Evening", start: "15:00", end: "23:00" }, { name: "Night", start: "23:00", end: "07:00" }];
const rules = (rule: string, hours: number, grace: number, shifts: unknown[], org: Org = a, as: Org = a) =>
  withRole(db, "authenticated", as.userId, (tx) => tx.query(`select public.set_facility_rules($1, $2, $3, $4, $5::jsonb)`, [org.facilityId, rule, hours, grace, JSON.stringify(shifts)]));
const due = async (iso: string) => (await db.query<{ d: Date }>(`select public._compute_due_at($1, $2::timestamptz) as d`, [a.facilityId, iso])).rows[0]!.d.toISOString();
const setTz = (tz: string) => db.query(`update public.facilities set timezone = $2 where id = $1`, [a.facilityId, tz]);

describe("hours rule (the default)", () => {
  it("is exactly N hours after collection, whatever the clock does", async () => {
    expect(await due("2026-12-01T00:00:00Z")).toBe("2026-12-01T12:00:00.000Z");
    expect(await due("2026-10-03T13:00:00Z")).toBe("2026-10-04T01:00:00.000Z");   // across the daylight-saving change: still 12 real hours
  });
});

describe("end-of-shift rule in Melbourne (UTC+10 in winter, UTC+11 in summer)", () => {
  beforeAll(async () => { await setTz("Australia/Melbourne"); await rules("end_of_shift", 12, 0, SHIFTS); });

  it("is the end of the shift the item was collected in", async () => {
    expect(await due("2026-06-10T23:30:00Z")).toBe("2026-06-11T05:00:00.000Z");   // 09:30 local, Day -> 15:00 local
    expect(await due("2026-06-11T04:00:00Z")).toBe("2026-06-11T05:00:00.000Z");   // 14:00 local, Day -> 15:00 local
    expect(await due("2026-06-11T06:00:00Z")).toBe("2026-06-11T13:00:00.000Z");   // 16:00 local, Evening -> 23:00 local
  });

  it("overnight shifts end the next morning when collected before midnight, and the same morning after it", async () => {
    expect(await due("2026-06-11T13:30:00Z")).toBe("2026-06-11T21:00:00.000Z");   // 23:30 local on the 11th -> 07:00 local on the 12th
    expect(await due("2026-06-10T17:00:00Z")).toBe("2026-06-10T21:00:00.000Z");   // 03:00 local on the 11th -> 07:00 local on the 11th
  });

  it("a shift boundary belongs to the shift that starts there", async () => {
    expect(await due("2026-06-10T21:00:00Z")).toBe("2026-06-11T05:00:00.000Z");   // exactly 07:00 local: Day, not Night
    expect(await due("2026-06-11T05:00:00Z")).toBe("2026-06-11T13:00:00.000Z");   // exactly 15:00 local: Evening, not Day
    expect(await due("2026-06-11T13:00:00Z")).toBe("2026-06-11T21:00:00.000Z");   // exactly 23:00 local: Night, not Evening
  });

  it("keeps local shift times across the start of daylight saving (Sunday 4 Oct 2026, 02:00 -> 03:00)", async () => {
    expect(await due("2026-10-03T13:00:00Z")).toBe("2026-10-03T20:00:00.000Z");   // Sat 23:00 AEST -> Sun 07:00 AEDT: only 7 real hours
    expect(await due("2026-10-03T15:00:00Z")).toBe("2026-10-03T20:00:00.000Z");   // Sun 01:00 AEST, same Night shift
  });

  it("keeps local shift times across the end of daylight saving (Sunday 5 Apr 2026, 03:00 -> 02:00)", async () => {
    expect(await due("2026-04-04T12:00:00Z")).toBe("2026-04-04T21:00:00.000Z");   // Sat 23:00 AEDT -> Sun 07:00 AEST: 9 real hours
  });

  it("a shift that ends in the skipped or repeated hour still gives a sensible time", async () => {
    await rules("end_of_shift", 12, 0, [{ name: "Late", start: "20:00", end: "02:30" }, { name: "Day", start: "07:00", end: "15:00" }]);
    const skipped = new Date(await due("2026-10-03T11:00:00Z")).getTime();         // Sat 21:00 AEST, ends 02:30 on the night 02:00-03:00 does not exist
    expect(skipped).toBeGreaterThanOrEqual(Date.parse("2026-10-03T15:30:00Z"));
    expect(skipped).toBeLessThanOrEqual(Date.parse("2026-10-03T16:30:00Z"));
    const repeated = await due("2026-04-04T10:00:00Z");                             // Sat 21:00 AEDT, ends 02:30 on the night 02:00-03:00 happens twice
    expect(["2026-04-04T15:30:00.000Z", "2026-04-04T16:30:00.000Z"]).toContain(repeated);
    await rules("end_of_shift", 12, 0, SHIFTS);
  });

  it("falls back to the hours rule when no shift covers the moment", async () => {
    await rules("end_of_shift", 6, 0, [{ name: "Day", start: "07:00", end: "15:00" }]);
    expect(await due("2026-06-11T10:00:00Z")).toBe("2026-06-11T16:00:00.000Z");   // 20:00 local is in no shift -> +6 h
    await rules("end_of_shift", 12, 0, SHIFTS);
  });

  it("uses each facility's own time zone", async () => {
    await setTz("Australia/Perth");                                                // UTC+8, no daylight saving
    expect(await due("2026-06-11T01:30:00Z")).toBe("2026-06-11T07:00:00.000Z");   // 09:30 Perth, Day -> 15:00 Perth
    await setTz("Australia/Melbourne");
  });
});

describe("collection stores the due time, and overdue follows due time plus grace", () => {
  const asset = () => a.assets[0]!;
  const open = async () => (await db.query<{ checked_out_at: Date; due_at: Date }>(`select checked_out_at, due_at from public.custody where asset_id = $1 and returned_at is null`, [asset().id])).rows[0]!;
  const board = async () => withRole(db, "authenticated", a.userId, async (tx) =>
    (await tx.query<{ display_status: string; due_at: Date | null; due_local: string | null }>(`select display_status, due_at, due_local from public.asset_board where id = $1`, [asset().id])).rows[0]!);

  it("a collection records exactly what the rules said at that moment", async () => {
    await rules("end_of_shift", 12, 0, SHIFTS);
    expect((await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: asset().qr })).ok).toBe(true);
    const c = await open();
    expect(c.due_at.toISOString()).toBe(await due(c.checked_out_at.toISOString()));
    expect(c.due_at.getTime()).toBeGreaterThan(c.checked_out_at.getTime());
    expect((await board()).due_local).toMatch(/^\d{2} \w{3} \d{4}, \d{2}:\d{2}$/);
  });

  it("editing shifts or hours later does not move the due time of equipment that is already out", async () => {
    const before = (await open()).due_at.toISOString();
    await rules("hours", 1, 0, []);
    await rules("end_of_shift", 3, 30, [{ name: "Only", start: "00:00", end: "12:00" }, { name: "Rest", start: "12:00", end: "00:00" }]);
    expect((await open()).due_at.toISOString()).toBe(before);
    await act(db, { action: "return", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: asset().qr });
    await rules("hours", 12, 0, []);
  });

  it("overdue starts after the due time plus the grace period, not before", async () => {
    await rules("hours", 12, 15, []);
    await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: asset().qr });
    const set = (secondsPastDue: number) => db.query(`update public.custody set due_at = now() - make_interval(secs => $2) where asset_id = $1 and returned_at is null`, [asset().id, secondsPastDue]);
    await set(-60);                     // due in a minute
    expect((await board()).display_status).toBe("checked_out");
    await set(5 * 60);                  // 5 minutes late, inside the 15 minute grace
    expect((await board()).display_status).toBe("checked_out");
    await set(15 * 60 + 5);             // past due plus grace
    expect((await board()).display_status).toBe("overdue");
    await act(db, { action: "return", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: asset().qr });
    await rules("hours", 12, 0, []);
  });
});

describe("set_facility_rules validation, permission and audit", () => {
  const bad = (rule: string, hours: number, grace: number, shifts: unknown[], message: RegExp) => expect(rules(rule, hours, grace, shifts)).rejects.toThrow(message);

  it("allows handover overlaps of up to 2 hours, but not three shifts at once or longer overlaps", async () => {
    await rules("hours", 12, 0, [{ name: "A", start: "07:00", end: "15:15" }, { name: "B", start: "15:00", end: "23:15" }, { name: "C", start: "23:00", end: "07:15" }]);
    await rules("hours", 12, 0, [{ name: "Night", start: "22:00", end: "06:00" }, { name: "Late", start: "21:00", end: "23:00" }]);   // 60 minutes, overnight
    await bad("hours", 12, 0, [{ name: "A", start: "07:00", end: "15:00" }, { name: "B", start: "12:00", end: "22:00" }], /at most 2 hours/);
    await bad("hours", 12, 0, [{ name: "Night", start: "22:00", end: "06:00" }, { name: "Early", start: "03:00", end: "09:00" }], /at most 2 hours/);
    await bad("hours", 12, 0, [{ name: "A", start: "07:00", end: "15:00" }, { name: "B", start: "14:00", end: "22:00" }, { name: "C", start: "14:30", end: "16:00" }], /two shifts can overlap/i);
    await bad("hours", 12, 0, [{ name: "A|B", start: "07:00", end: "15:00" }], /cannot contain/);
    await rules("hours", 12, 0, [{ name: "A", start: "07:00", end: "15:00" }, { name: "B", start: "15:00", end: "22:00" }, { name: "C", start: "22:00", end: "07:00" }]);   // touching is fine
  });

  it("refuses bad input", async () => {
    await bad("hours", 12, 0, [{ name: "A", start: "07:00", end: "07:00" }], /different times/);
    await bad("hours", 12, 0, [{ name: "A", start: "seven", end: "15:00" }], /look like 07:00/);
    await bad("hours", 12, 0, [{ name: "", start: "07:00", end: "15:00" }], /needs a name/);
    await bad("hours", 12, 0, [{ name: "Day", start: "07:00", end: "12:00" }, { name: "day", start: "13:00", end: "15:00" }], /different/);
    await bad("hours", 12, 0, Array.from({ length: 7 }, (_, i) => ({ name: `S${i}`, start: `0${i}:00`, end: `0${i}:30` })), /at most 6/);
    await bad("end_of_shift", 12, 0, [], /at least one shift/);
    await bad("whenever", 12, 0, [], /Unknown due rule/);
    await bad("hours", 0, 0, [], /Hours must be/);
    await bad("hours", 721, 0, [], /Hours must be/);
    await bad("hours", 12, 1441, [], /Grace must be/);
  });

  it("only people with the shifts permission can change it, and only for their own organisation", async () => {
    await expect(rules("hours", 12, 0, [], a, f.b)).rejects.toThrow(/Not authorised/);
    await expect(rules("hours", 12, 0, [], f.b, a)).rejects.toThrow(/Not authorised/);
    for (const [role, ok] of [["anon", false], ["service_role", false], ["authenticated", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.set_facility_rules(uuid,text,integer,integer,jsonb)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });

  it("changes are audited and shifts are only visible inside the organisation", async () => {
    await rules("end_of_shift", 10, 5, SHIFTS);
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'facility_rules_changed' order by created_at desc limit 1`);
    expect(log.rows[0]!.detail).toBe("end_of_shift, 10 h, grace 5 min, 3 shifts");
    const mine = await withRole(db, "authenticated", a.userId, async (tx) => (await tx.query<{ n: number }>(`select count(*)::int n from public.shifts`)).rows[0]!.n);
    const theirs = await withRole(db, "authenticated", f.b.userId, async (tx) => (await tx.query<{ n: number }>(`select count(*)::int n from public.shifts`)).rows[0]!.n);
    expect([mine, theirs]).toEqual([3, 0]);
    await expect(withRole(db, "authenticated", a.userId, (tx) => tx.query(`insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) values ('${a.orgId}', '${a.facilityId}', 'X', '01:00', '02:00')`))).rejects.toThrow(/permission denied/i);
  });
});

describe("existing custody gets a due time when the migration is applied", () => {
  it("equipment already out becomes due checked-out time plus the facility's hours", async () => {
    const old = new PGlite({ extensions: { pgcrypto } });
    await old.exec(bootstrapSql());
    const dir = join(__dirname, "..", "..", "supabase", "migrations");
    const files = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort();
    const idx = files.findIndex((x) => x.includes("shifts_due"));
    for (const file of files.slice(0, idx)) await old.exec(readFileSync(join(dir, file), "utf8"));
    const user = "eeeeeeee-0000-4000-8000-0000000000e1";
    await old.query(`insert into auth.users (id, email) values ($1, 'o@example.test')`, [user]);
    const org = (await old.query<{ id: string }>(`insert into public.organizations (name) values ('O') returning id`)).rows[0]!.id;
    const fac = (await old.query<{ id: string }>(`insert into public.facilities (org_id, name, overdue_hours) values ($1, 'F', 8) returning id`, [org])).rows[0]!.id;
    const person = (await old.query<{ id: string }>(`insert into public.people (org_id, employee_ref, credential_state) values ($1, 'e1', 'legacy') returning id`, [org])).rows[0]!.id;
    const staff = (await old.query<{ id: string }>(`insert into public.staff (org_id, facility_id, display_name, person_id) values ($1, $2, 'P', $3) returning id`, [org, fac, person])).rows[0]!.id;
    const asset = (await old.query<{ id: string }>(`insert into public.assets (org_id, facility_id, name, short_code, qr_token, status) values ($1, $2, 'Phone', 'PHONE1', public._new_qr_token(), 'checked_out') returning id`, [org, fac])).rows[0]!.id;
    await old.query(`insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at) values ($1, $2, $3, $4, '2026-12-01T00:00:00Z')`, [org, fac, asset, staff]);
    await old.exec(readFileSync(join(dir, files[idx]!), "utf8"));
    const r = await old.query<{ due_at: Date }>(`select due_at from public.custody`);
    expect(r.rows[0]!.due_at.toISOString()).toBe("2026-12-01T08:00:00.000Z");
    await old.close();
  });
});
