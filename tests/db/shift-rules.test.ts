import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, makeKiosk, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
  await db.query(`update public.facilities set timezone = 'UTC' where id = $1`, [a.facilityId]);
});
afterAll(async () => { await db.close(); });

const DEFAULTS = [{ name: "AM", start: "07:00", end: "15:15" }, { name: "PM", start: "15:00", end: "23:15" }, { name: "Night", start: "23:00", end: "07:15" }];
const rules = (rule: string, shifts: unknown[], grace = 0, as: Org = a) =>
  withRole(db, "authenticated", as.userId, (tx) => tx.query(`select public.set_facility_rules($1, $2, 12, $3, $4::jsonb)`, [a.facilityId, rule, grace, JSON.stringify(shifts)]));
const resolve = async (iso: string, choice: string | null = null) =>
  (await db.query<{ shift_name: string; due_at: Date }>(`select shift_name, due_at from public._resolve_shift($1, $2::timestamptz, $3)`, [a.facilityId, iso, choice])).rows[0];
const at = (iso: string, choice: string | null = null) => resolve(iso, choice).then((r) => r && { shift: r.shift_name, due: r.due_at.toISOString() });
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

describe("assigned shift and its deadline (AM 07:00-15:15, PM 15:00-23:15, Night 23:00-07:15)", () => {
  beforeAll(async () => { await rules("end_of_shift", DEFAULTS); });

  it("outside an overlap, the only running shift is used", async () => {
    expect(await at("2026-06-10T09:00:00Z")).toEqual({ shift: "AM", due: "2026-06-10T15:15:00.000Z" });
    expect(await at("2026-06-10T18:00:00Z")).toEqual({ shift: "PM", due: "2026-06-10T23:15:00.000Z" });
  });

  it("during a handover the incoming shift is assumed, unless the person chooses the outgoing one", async () => {
    expect(await at("2026-06-10T15:05:00Z")).toEqual({ shift: "PM", due: "2026-06-10T23:15:00.000Z" });
    expect(await at("2026-06-10T15:05:00Z", "AM")).toEqual({ shift: "AM", due: "2026-06-10T15:15:00.000Z" });
  });

  it("night shifts cross midnight correctly, before and after midnight", async () => {
    expect(await at("2026-06-10T23:10:00Z")).toEqual({ shift: "Night", due: "2026-06-11T07:15:00.000Z" });
    expect(await at("2026-06-10T23:10:00Z", "PM")).toEqual({ shift: "PM", due: "2026-06-10T23:15:00.000Z" });
    expect(await at("2026-06-11T03:00:00Z")).toEqual({ shift: "Night", due: "2026-06-11T07:15:00.000Z" });
    expect(await at("2026-06-11T07:05:00Z")).toEqual({ shift: "AM", due: "2026-06-11T15:15:00.000Z" });
    expect(await at("2026-06-11T07:05:00Z", "Night")).toEqual({ shift: "Night", due: "2026-06-11T07:15:00.000Z" });
  });

  it("a double shift is due at the end of the following shift", async () => {
    expect(await at("2026-06-10T09:00:00Z", "AM|double")).toEqual({ shift: "AM", due: "2026-06-10T23:15:00.000Z" });
    expect(await at("2026-06-11T03:00:00Z", "Night|double")).toEqual({ shift: "Night", due: "2026-06-11T15:15:00.000Z" });
  });

  it("a choice of a shift that is not running is REFUSED, never quietly replaced by another shift's deadline (audit finding 12)", async () => {
    for (const choice of ["PM", "PM|double", "nonsense|||", "|double", "am"]) {
      await expect(at("2026-06-10T09:00:00Z", choice), choice).rejects.toThrow(/not available/);
    }
    expect(await at("2026-06-10T09:00:00Z", "AM")).toEqual({ shift: "AM", due: "2026-06-10T15:15:00.000Z" });
  });

  it("a double shift works only for a pair the manager approved (audit finding 11)", async () => {
    await db.query(`update public.facilities set double_shift_pairs = '[["PM","Night"]]'::jsonb where id = $1`, [a.facilityId]);
    await expect(at("2026-06-10T09:00:00Z", "AM|double")).rejects.toThrow(/double shift is not set up/);
    expect(await at("2026-06-10T18:00:00Z", "PM|double")).toEqual({ shift: "PM", due: "2026-06-11T07:15:00.000Z" });
    // the staff choice list offers a double only where it is approved
    const o = (await db.query<{ o: { name: string; double_until: string | null }[] }>(`select public._shift_options($1, '2026-06-10T15:05:00Z'::timestamptz) as o`, [a.facilityId])).rows[0]!.o;
    expect(o.find((x) => x.name === "AM")!.double_until).toBeNull();
    expect(o.find((x) => x.name === "PM")!.double_until).not.toBeNull();
    await db.query(`update public.facilities set double_shift_pairs = '[["AM","PM"],["PM","Night"],["Night","AM"]]'::jsonb where id = $1`, [a.facilityId]);
  });

  it("keeps local times across daylight saving (Melbourne, Sunday 4 Oct 2026)", async () => {
    await db.query(`update public.facilities set timezone = 'Australia/Melbourne' where id = $1`, [a.facilityId]);
    // Sat 23:05 AEST (13:05Z): Night until Sun 07:15 AEDT (20:15Z) - only 7h10m of real time
    expect(await at("2026-10-03T13:05:00Z")).toEqual({ shift: "Night", due: "2026-10-03T20:15:00.000Z" });
    await db.query(`update public.facilities set timezone = 'UTC' where id = $1`, [a.facilityId]);
  });

  it("each new holding records its shift; the due time follows the shift only under the end-of-shift rule", async () => {
    const ins = async (choice: string) => {
      let row: { shift_name: string; due_at: Date } | undefined;
      await db.transaction(async (tx) => {
        await tx.query(`select set_config('assettap.shift_choice', $1, true)`, [choice]);
        const r = await tx.query<{ shift_name: string; due_at: Date }>(
          `insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at, due_at) values ($1, $2, $3, $4, '2026-06-10T15:05:00Z', '2026-06-11T03:05:00Z')
           returning shift_name, due_at`, [a.orgId, a.facilityId, a.assets[2]!.id, a.staff[0]!.id]);
        row = r.rows[0];
        await tx.rollback();
      });
      return row!;
    };
    expect(await ins("AM")).toMatchObject({ shift_name: "AM", due_at: new Date("2026-06-10T15:15:00Z") });
    await rules("hours", DEFAULTS);
    expect(await ins("AM")).toMatchObject({ shift_name: "AM", due_at: new Date("2026-06-11T03:05:00Z") });
    await rules("end_of_shift", DEFAULTS);
  });
});

describe("staff choose their shift during a handover overlap (live clock)", () => {
  // Two shifts around "now": Outgoing ends in 10 minutes, Incoming started 5 minutes ago.
  const now = new Date(Math.floor(Date.now() / 60000) * 60000);
  const plus = (min: number) => hhmm(new Date(now.getTime() + min * 60000));
  const live = [{ name: "Outgoing", start: plus(-120), end: plus(10) }, { name: "Incoming", start: plus(-5), end: plus(480) }];
  const asset = () => a.assets[0]!;
  const pin = () => a.staff[0]!.pin;

  beforeAll(async () => { await rules("end_of_shift", live); });

  it("a lookup offers both running shifts, with their end times, and the double-shift end", async () => {
    const r = await act(db, { action: "lookup", pin: pin(), facilityId: a.facilityId, qr: asset().qr }) as unknown as { ok: boolean; shift_options: { name: string; ends_at: string; double_until: string | null }[] };
    expect(r.ok).toBe(true);
    expect(r.shift_options.map((o) => o.name)).toEqual(["Incoming", "Outgoing"]);
    expect(new Date(r.shift_options[1]!.ends_at).getTime()).toBe(now.getTime() + 10 * 60000);
  });

  it("a shared-tablet lookup offers the same choice", async () => {
    const kioskId = await makeKiosk(db, a, "7");
    const r = await act(db, { action: "lookup", pin: pin(), facilityId: a.facilityId, kioskId }) as unknown as { ok: boolean; shift_options: { name: string }[] };
    expect(r.ok).toBe(true);
    expect(r.shift_options.map((o) => o.name)).toEqual(["Incoming", "Outgoing"]);
  });

  it("collecting for the outgoing shift is due at its end; the response says when", async () => {
    const r = await act(db, { action: "collect", pin: pin(), facilityId: a.facilityId, qr: asset().qr, shift: "Outgoing" }) as unknown as { ok: boolean; due_at: string };
    expect(r.ok).toBe(true);
    expect(new Date(r.due_at).getTime()).toBe(now.getTime() + 10 * 60000);
    const c = (await db.query<{ shift_name: string }>(`select shift_name from public.custody where asset_id = $1 and returned_at is null`, [asset().id])).rows[0]!;
    expect(c.shift_name).toBe("Outgoing");
  });

  it("is not shown as overdue during the handover", async () => {
    const r = await withRole(db, "authenticated", a.userId, (tx) => tx.query<{ display_status: string }>(`select display_status from public.asset_board where id = $1`, [asset().id]));
    expect(r.rows[0]!.display_status).toBe("checked_out");
    await act(db, { action: "return", pin: pin(), facilityId: a.facilityId, qr: asset().qr });
  });

  it("without a choice, the incoming shift is used", async () => {
    const r = await act(db, { action: "collect", pin: pin(), facilityId: a.facilityId, qr: asset().qr }) as unknown as { ok: boolean; due_at: string };
    expect(new Date(r.due_at).getTime()).toBe(now.getTime() + 480 * 60000);
    await act(db, { action: "return", pin: pin(), facilityId: a.facilityId, qr: asset().qr });
  });

  it("there is no question when only one shift is running, or under the hours rule", async () => {
    await rules("hours", live);
    const r = await act(db, { action: "lookup", pin: pin(), facilityId: a.facilityId, qr: asset().qr }) as unknown as { shift_options: unknown[] };
    expect(r.shift_options).toEqual([]);
    await rules("end_of_shift", [{ name: "Only", start: plus(-60), end: plus(60) }]);
    const r2 = await act(db, { action: "lookup", pin: pin(), facilityId: a.facilityId, qr: asset().qr }) as unknown as { shift_options: unknown[] };
    expect(r2.shift_options).toEqual([]);
  });
});

describe("managers can extend a due time", () => {
  const asset = () => a.assets[1]!;
  beforeAll(async () => {
    await rules("hours", []);
    await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: asset().qr });
  });
  const extend = (as: Org, until: string, reason = "Covering a double shift") =>
    withRole(db, "authenticated", as.userId, (tx) => tx.query(`select public.extend_due($1, $2::timestamptz, $3)`, [asset().id, until, reason]));

  it("moves the due time and writes an audit entry", async () => {
    const until = new Date(Date.now() + 20 * 3600_000).toISOString();
    await extend(a, until);
    const c = (await db.query<{ due_at: Date; due_extended_at: Date | null }>(`select due_at, due_extended_at from public.custody where asset_id = $1 and returned_at is null`, [asset().id])).rows[0]!;
    expect(c.due_at.toISOString()).toBe(until);
    expect(c.due_extended_at).not.toBeNull();
    const audit = await db.query(`select 1 from public.audit_log where action = 'due_extended' and subject_id = $1`, [asset().id]);
    expect(audit.rows.length).toBe(1);
  });

  it("refuses another organisation, times in the past or too far ahead, and no reason", async () => {
    await expect(extend(f.b, new Date(Date.now() + 3600_000).toISOString())).rejects.toThrow();
    await expect(extend(a, new Date(Date.now() - 60_000).toISOString())).rejects.toThrow(/next 7 days/);
    await expect(extend(a, new Date(Date.now() + 8 * 86400_000).toISOString())).rejects.toThrow(/next 7 days/);
    await expect(extend(a, new Date(Date.now() + 3600_000).toISOString(), "")).rejects.toThrow(/reason/);
  });

  it("browser roles cannot call the internal shift helpers", async () => {
    for (const fn of ["public._resolve_shift(uuid,timestamptz,text)", "public._shift_options(uuid,timestamptz)", "public._shift_instances(uuid,timestamptz)"]) {
      for (const role of ["anon", "authenticated"]) {
        const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, fn]);
        expect(r.rows[0]!.ok, `${role} ${fn}`).toBe(false);
      }
    }
  });
});
