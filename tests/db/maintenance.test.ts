import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, makeKiosk, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let kiosk = "";
let startedAt = new Date();
const U = {
  admin: "eeeeeeee-0000-4000-8000-0000000000c1",
  fm: "eeeeeeee-0000-4000-8000-0000000000c2",
  fmNone: "eeeeeeee-0000-4000-8000-0000000000c3",
  viewer: "eeeeeeee-0000-4000-8000-0000000000c4",
};
beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; kiosk = await makeKiosk(db, a, "7");
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  const role = (u: string, r: string) => db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, a.orgId, r]);
  await role(U.admin, "org_admin"); await role(U.fm, "facility_manager"); await role(U.fmNone, "facility_manager"); await role(U.viewer, "viewer");
  for (const u of [U.fm, U.viewer]) await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [u, a.orgId, a.facilityId]);
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  startedAt = (await db.query<{ t: Date }>(`select clock_timestamp() as t`)).rows[0]!.t;
  await db.exec(`delete from public.notification_outbox; delete from public.notification_prefs; delete from public.pin_attempts`);
  await db.exec(`alter table public.maintenance_records disable trigger maintenance_records_no_update_delete;
                 delete from public.maintenance_records; delete from public.maintenance_plans;
                 alter table public.maintenance_records enable trigger maintenance_records_no_update_delete`);
  await db.exec(`update public.transfers set status = 'cancelled', resolved_at = now(), resolved_by = 'system' where status = 'pending'`);
  await db.exec(`update public.custody set returned_at = now() where returned_at is null; update public.assets set status = 'available'`);
  await db.exec(`update public.facilities set alerts_enabled = false, timezone = 'Australia/Sydney'`);
});

const phone = () => a.assets[0]!;
const alex = () => a.staff[0]!;
const mgr = <T,>(as: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", as, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const create = async (o: { title?: string; days?: number; list?: unknown; block?: boolean; due?: string | null; asset?: string; as?: string } = {}) =>
  (await mgr(o.as ?? a.userId, (q) => q(`select public.create_maintenance_plan($1, $2, $3, $4::jsonb, $5, $6::timestamptz) as id`,
    [o.asset ?? phone().id, o.title ?? "Battery check", o.days ?? 30, JSON.stringify(o.list ?? ["Battery holds charge", "Screen clean"]), o.block ?? false, o.due ?? null])))[0]!.id as string;
const record = (id: string, result: string, ticks: boolean[] | null = [true, true], note?: string, as = a.userId) =>
  mgr(as, (q) => q(`select public.record_inspection($1, $2, $3::jsonb, $4)`, [id, result, JSON.stringify(ticks ?? []), note ?? null]));
const plan = async (id: string) => (await db.query<{ next_due_at: Date; last_done_at: Date | null; active: boolean }>(`select next_due_at, last_done_at, active from public.maintenance_plans where id = $1`, [id])).rows[0]!;
const status = async () => (await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone().id])).rows[0]!.status;
const qr = (action: string, extra: Partial<Parameters<typeof act>[1]> = {}) => act(db, { action, pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, key: newKey(), ...extra });
const svc = <T,>(fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const sweep = async (iso: string) => (await svc((q) => q(`select public.sweep_alerts($1::timestamptz) as r`, [iso])))[0]!.r as { maintenance: number };
const mail = async () => (await db.query<{ recipient_email: string; payload: Record<string, unknown>; dedupe_key: string }>(`select recipient_email, payload, dedupe_key from public.notification_outbox where kind = 'maintenance_due' order by recipient_email`)).rows;

describe("creating an inspection plan", () => {
  it("stores the plan, tidies the checklist, sets the first due date one interval away, and writes an audit entry", async () => {
    const id = await create({ title: "  Radio battery  ", days: 14, list: ["  Battery ok ", "", "Aerial straight"] });
    const row = (await db.query<{ title: string; checklist: string[]; interval_days: number; block_collect: boolean; active: boolean; due_in_days: number }>(
      `select title, checklist, interval_days, block_collect, active, round(extract(epoch from (next_due_at - now())) / 86400.0)::int as due_in_days from public.maintenance_plans where id = $1`, [id])).rows[0]!;
    expect(row).toEqual({ title: "Radio battery", checklist: ["Battery ok", "Aerial straight"], interval_days: 14, block_collect: false, active: true, due_in_days: 14 });
    const log = await db.query<{ detail: string; actor_email: string | null }>(`select detail, actor_email from public.audit_log where action = 'maintenance_plan_created' and subject_id = $1`, [id]);
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]!.detail).toBe("Radio battery, every 14 days");
  });

  it("rejects bad input with plain messages", async () => {
    await expect(create({ title: "" })).rejects.toThrow(/Give the inspection a name/);
    await expect(create({ title: "x".repeat(81) })).rejects.toThrow(/Give the inspection a name/);
    await expect(create({ days: 0 })).rejects.toThrow(/Repeat every 1 to 730 days/);
    await expect(create({ days: 731 })).rejects.toThrow(/Repeat every 1 to 730 days/);
    await expect(create({ list: Array.from({ length: 21 }, (_, i) => `Item ${i}`) })).rejects.toThrow(/up to 20 items/);
    await expect(create({ list: ["x".repeat(121)] })).rejects.toThrow(/up to 120 characters/);
    await expect(create({ list: [5] })).rejects.toThrow(/must be text/);
    await expect(create({ list: "not a list" as unknown })).rejects.toThrow(/up to 20 items|array/i);
    await db.query(`update public.assets set status = 'retired' where id = $1`, [phone().id]);
    await expect(create()).rejects.toThrow(/Retired items cannot have inspections/);
  });

  it("allows at most 10 active plans per item", async () => {
    for (let i = 0; i < 10; i++) await create({ title: `Check ${i}` });
    await expect(create({ title: "One too many" })).rejects.toThrow(/up to 10 active/);
  });

  it("is limited to people who may manage equipment in that facility", async () => {
    await create({ as: U.admin });
    await create({ as: U.fm });
    await expect(create({ as: U.fmNone })).rejects.toThrow(/Not authorised/);
    await expect(create({ as: U.viewer })).rejects.toThrow(/Not authorised/);
    await expect(create({ as: f.b.userId })).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.create_maintenance_plan($1, 'x', 5)`, [phone().id]))).rejects.toThrow(/permission denied/i);
    await expect(withRole(db, "service_role", null, (tx) => tx.query(`select public.create_maintenance_plan($1, 'x', 5)`, [phone().id]))).rejects.toThrow(/permission denied/i);
  });
});

describe("recording an inspection", () => {
  it("a pass moves the next due date one interval on, keeps the record, and adds a history entry", async () => {
    const id = await create({ days: 30, due: "2026-01-01T00:00:00Z" });
    await record(id, "pass", [true, true], "All good");
    const p = await plan(id);
    expect(p.last_done_at).not.toBeNull();
    const gap = Math.round((p.next_due_at.getTime() - p.last_done_at!.getTime()) / 86_400_000);
    expect(gap).toBe(30);
    const recs = await db.query<{ result: string; checklist_results: { item: string; ok: boolean }[]; note: string; done_by: string }>(`select result, checklist_results, note, done_by from public.maintenance_records where plan_id = $1`, [id]);
    expect(recs.rows).toEqual([{ result: "pass", checklist_results: [{ item: "Battery holds charge", ok: true }, { item: "Screen clean", ok: true }], note: "All good", done_by: a.userId }]);
    const ev = await db.query<{ type: string; note: string }>(`select type, note from public.asset_events where asset_id = $1 and type like 'inspection_%' and created_at >= $2`, [phone().id, startedAt]);
    expect(ev.rows).toEqual([{ type: "inspection_passed", note: "Battery check" }]);
  });

  it("a pass needs every checklist item ticked; the answers must match the checklist", async () => {
    const id = await create();
    await expect(record(id, "pass", [true, false])).rejects.toThrow(/Tick every checklist item/);
    await expect(record(id, "pass", [true])).rejects.toThrow(/Answer every checklist item/);
    await expect(record(id, "pass", null)).rejects.toThrow(/Answer every checklist item/);
    await expect(record(id, "maybe", [true, true])).rejects.toThrow(/Choose pass or fail/);
    expect((await db.query(`select 1 from public.maintenance_records`)).rows).toHaveLength(0);
  });

  it("a plan with no checklist can be passed with no answers", async () => {
    const id = await create({ list: [] });
    await record(id, "pass", []);
    expect((await db.query(`select 1 from public.maintenance_records where plan_id = $1`, [id])).rows).toHaveLength(1);
  });

  it("a fail makes it due now, sends an available item to the faulty list and says why in the history", async () => {
    const id = await create({ days: 30, due: "2099-01-01T00:00:00Z" });
    await record(id, "fail", [true, false], "Battery will not hold charge");
    const p = await plan(id);
    expect(p.next_due_at.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(await status()).toBe("faulty");
    const ev = await db.query<{ type: string; note: string }>(`select type, note from public.asset_events where asset_id = $1 and created_at >= $2 and (type like 'inspection_%' or type = 'fault_reported') order by type`, [phone().id, startedAt]);
    expect(ev.rows).toEqual([
      { type: "fault_reported", note: "Failed inspection: Battery check" },
      { type: "inspection_failed", note: "Battery check: Battery will not hold charge" },
    ]);
  });

  it("a fail on an item that is checked out records it but does not disturb the holder", async () => {
    const id = await create();
    await qr("collect");
    await record(id, "fail", [false, false]);
    expect(await status()).toBe("checked_out");
    expect(await qr("return")).toMatchObject({ ok: true });
  });

  it("a paused plan cannot be recorded; resuming works; both are audited", async () => {
    const id = await create();
    await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_active($1, false)`, [id]));
    await expect(record(id, "pass")).rejects.toThrow(/paused/);
    await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_active($1, true)`, [id]));
    await record(id, "pass");
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'maintenance_plan_changed' and subject_id = $1 order by created_at, id`, [id]);
    expect(log.rows.map((r) => r.detail)).toEqual(["Battery check: paused", "Battery check: resumed"]);
  });

  it("only managers of that facility can record or pause", async () => {
    const id = await create();
    for (const who of [U.viewer, U.fmNone, f.b.userId]) {
      await expect(record(id, "pass", [true, true], undefined, who)).rejects.toThrow(/Not authorised/);
      await expect(mgr(who, (q) => q(`select public.set_maintenance_plan_active($1, false)`, [id]))).rejects.toThrow(/Not authorised/);
    }
    await record(id, "pass", [true, true], undefined, U.fm);
  });

  it("records can never be changed or removed, by anyone", async () => {
    const id = await create();
    await record(id, "pass");
    await expect(db.query(`update public.maintenance_records set result = 'fail'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.maintenance_records`)).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.maintenance_records`)).rejects.toThrow(/append-only/);
    for (const role of ["authenticated", "anon", "service_role"] as const) {
      await expect(withRole(db, role, role === "anon" ? null : a.userId, (tx) => tx.query(`delete from public.maintenance_records`))).rejects.toThrow(/permission denied/i);
      await expect(withRole(db, role, role === "anon" ? null : a.userId, (tx) => tx.query(`insert into public.maintenance_records (org_id, facility_id, plan_id, asset_id, result) values ($1,$2,$3,$4,'pass')`, [a.orgId, a.facilityId, id, phone().id]))).rejects.toThrow(/permission denied/i);
    }
  });
});

describe("schedule maths across daylight saving", () => {
  it("30 days after a 10:00 Sydney inspection is 10:00 Sydney again, even over the October clock change", async () => {
    const r = await db.query<{ local: string; hours: number }>(
      `select to_char(public._add_local_days('Australia/Sydney', '2026-09-20T00:00:00Z', 30) at time zone 'Australia/Sydney', 'YYYY-MM-DD HH24:MI') as local,
              extract(epoch from (public._add_local_days('Australia/Sydney', '2026-09-20T00:00:00Z', 30) - '2026-09-20T00:00:00Z'::timestamptz)) / 3600 as hours`);
    expect(r.rows[0]!.local).toBe("2026-10-20 10:00");   // 2026-09-20T00:00Z is 10:00 AEST; DST begins 4 Oct
    expect(Number(r.rows[0]!.hours)).toBe(30 * 24 - 1);          // one hour shorter because the clocks went forward
  });
  it("and one hour longer when the clocks go back", async () => {
    const r = await db.query<{ local: string; hours: number }>(
      `select to_char(public._add_local_days('Australia/Sydney', '2026-03-20T00:00:00Z', 30) at time zone 'Australia/Sydney', 'YYYY-MM-DD HH24:MI') as local,
              extract(epoch from (public._add_local_days('Australia/Sydney', '2026-03-20T00:00:00Z', 30) - '2026-03-20T00:00:00Z'::timestamptz)) / 3600 as hours`);
    expect(r.rows[0]!.local).toBe("2026-04-19 11:00");   // 2026-03-20T00:00Z is 11:00 AEDT; DST ends 5 Apr
    expect(Number(r.rows[0]!.hours)).toBe(30 * 24 + 1);
  });
});

describe("stopping collection of an item whose inspection is overdue", () => {
  const OVERDUE = "2020-01-01T00:00:00Z";
  it("a plan that is overdue but not set to block never stops a collect", async () => {
    await create({ block: false, due: OVERDUE });
    expect(await qr("collect")).toMatchObject({ ok: true });
    await qr("return");
  });

  it("an overdue plan set to block stops a collect with a clear message, hides the item on the tablet, and a pass releases it", async () => {
    const id = await create({ block: true, due: OVERDUE });
    expect(await qr("lookup")).toMatchObject({ ok: true, state: "inspection_due" });
    const denied = await qr("collect");
    expect(denied).toMatchObject({ ok: false, code: "inspection_due" });
    expect(String(denied.message)).toMatch(/safety check/);
    expect(await status()).toBe("available");
    const list = await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk });
    expect(JSON.stringify(list.available)).not.toContain(phone().id);
    await record(id, "pass");
    expect(await qr("lookup")).toMatchObject({ state: "available" });
    expect(await qr("collect")).toMatchObject({ ok: true });
  });

  it("is not blocked before it is due, while paused, or for a plan that does not block", async () => {
    const id = await create({ block: true, due: "2099-01-01T00:00:00Z" });
    expect(await qr("lookup")).toMatchObject({ state: "available" });
    await db.query(`update public.maintenance_plans set next_due_at = $2::timestamptz where id = $1`, [id, OVERDUE]);
    expect(await qr("lookup")).toMatchObject({ state: "inspection_due" });
    await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_active($1, false)`, [id]));
    expect(await qr("lookup")).toMatchObject({ state: "available" });
  });

  it("never stops a return, a hand-over, or a fault report on an item already out", async () => {
    await qr("collect");
    await create({ block: true, due: OVERDUE });
    const sam = a.staff[1]!;
    expect(await qr("offer_transfer", { toRef: sam.ref })).toMatchObject({ ok: true });
    expect(await act(db, { action: "accept_transfer", pin: sam.pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() })).toMatchObject({ ok: true });
    expect(await act(db, { action: "return", pin: sam.pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() })).toMatchObject({ ok: true });
  });
});

describe("due alerts", () => {
  const MAIL_AT = "2026-12-01T00:00:00Z";
  const alerts = (on: boolean) => db.query(`update public.facilities set alerts_enabled = $1`, [on]);

  it("nothing is queued while alerts are off, which is the default", async () => {
    await create({ due: "2026-11-01T00:00:00Z" });
    expect((await sweep(MAIL_AT)).maintenance).toBe(0);
    expect(await mail()).toHaveLength(0);
  });

  it("when on, managers (not viewers, not other facilities) are told once per due date, with no names or notes", async () => {
    await alerts(true);
    const id = await create({ title: "Radio battery check", due: "2026-11-30T00:00:00Z" });
    expect((await sweep(MAIL_AT)).maintenance).toBe(3);
    expect((await sweep(MAIL_AT)).maintenance).toBe(0);
    expect((await sweep("2026-12-05T00:00:00Z")).maintenance).toBe(0);
    const rows = await mail();
    expect(rows.map((r) => r.recipient_email)).toEqual(["A@example.test", "admin@example.test", "fm@example.test"]);
    expect(rows[0]!.payload).toMatchObject({ asset_id: phone().id, plan_title: "Radio battery check", facility_name: expect.any(String) });
    expect(JSON.stringify(rows)).not.toMatch(/Test staff|pin/i);
    // after a pass the next due date is a new cycle and alerts again when it comes round
    await record(id, "pass");
    const next = (await plan(id)).next_due_at.getTime() + 60_000;
    expect((await sweep(new Date(next).toISOString())).maintenance).toBe(3);
  });

  it("paused plans, retired items and not-yet-due plans are quiet; a person can switch the kind off", async () => {
    await alerts(true);
    const paused = await create({ title: "Paused", due: "2026-11-30T00:00:00Z" });
    await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_active($1, false)`, [paused]));
    await create({ title: "Future", due: "2027-01-01T00:00:00Z", asset: a.assets[1]!.id });
    expect((await sweep(MAIL_AT)).maintenance).toBe(0);
    await create({ title: "Due", due: "2026-11-30T00:00:00Z", asset: a.assets[2]!.id });
    await mgr(U.admin, (q) => q(`select public.set_notification_pref('maintenance', false)`));
    expect((await sweep(MAIL_AT)).maintenance).toBe(2);
    expect((await mail()).map((r) => r.recipient_email)).toEqual(["A@example.test", "fm@example.test"]);
    await db.exec(`update public.assets set status = 'retired' where id = '${a.assets[2]!.id}'`);
    await db.exec(`delete from public.notification_outbox`);
    expect((await sweep(MAIL_AT)).maintenance).toBe(0);
  });
});

describe("who can read plans and records", () => {
  it("people in this facility's organisation can; another organisation sees nothing", async () => {
    const id = await create();
    await record(id, "pass");
    const count = (who: string) => mgr(who, async (q) => ((await q(`select (select count(*) from public.maintenance_plans)::int p, (select count(*) from public.maintenance_records)::int r`))[0]));
    expect(await count(a.userId)).toEqual({ p: 1, r: 1 });
    expect(await count(U.viewer)).toEqual({ p: 1, r: 1 });
    expect(await count(f.b.userId)).toEqual({ p: 0, r: 0 });
    await expect(mgr(a.userId, (q) => q(`update public.maintenance_plans set active = false`))).rejects.toThrow(/permission denied/i);
  });
});
