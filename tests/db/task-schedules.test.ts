/**
 * Stage 5 part 1 (migration 20270105000100): recurring task schedules and repeatable occurrence generation.
 * Real migrations on PGlite. Covers who may manage schedules, the validation, idempotent generation, shifts that run overnight,
 * daylight-saving changes, days of the week, no back-filling, missed tasks, manager skips, append-only events and tenant isolation.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const VIEWER = "eeeeeeee-0000-4000-8000-0000000000e1";
const mgr = <T,>(user: string, fn: (q: Q) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const svc = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
const TZ = "Australia/Sydney";
const at = (local: string) => `${local}|${TZ}`; // helper label only
const instant = async (local: string) => (await db.query<{ t: string }>(`select ($1::timestamp at time zone $2)::text as t`, [local, TZ])).rows[0]!.t;

const DEF = JSON.stringify({ fields: [{ key: "done", label: "Done", type: "yes_no", required: true }] });
let taskTemplate = "";
let inspectionTemplate = "";
let draftTemplate = "";

const create = (o: { mode?: string; shift?: string | null; start?: string | null; due?: string | null; days?: number[]; title?: string; template?: string | null; user?: string; facility?: string } = {}) =>
  mgr(o.user ?? a.userId, async (q) => (await q(`select public.create_task_schedule($1, $2, $3, $4, $5, $6, $7, $8::int[]) as id`,
    [o.facility ?? a.facilityId, o.title ?? "Wipe handsets", o.template ?? null, o.mode ?? "time", o.shift ?? null, o.start === undefined ? "06:00" : o.start, o.due === undefined ? "07:00" : o.due, `{${(o.days ?? [1, 2, 3, 4, 5, 6, 7]).join(",")}}`]))[0]!.id as string);
const generate = async (local: string) => svc(async (q) => (await q(`select public.generate_task_occurrences(($1::timestamp at time zone $2)) as r`, [local, TZ]))[0]!.r as { created: number; missed: number });
const occs = async (sched?: string) => (await db.query<Row>(`select * from public.task_occurrences ${sched ? `where schedule_id = '${sched}'` : ""} order by starts_at`)).rows;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  await db.query(`update public.facilities set timezone = $1`, [TZ]);
  await db.query(`insert into auth.users (id, email) values ($1, 'viewer@example.test')`, [VIEWER]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [VIEWER, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [VIEWER, a.orgId, a.facilityId]);
  const mk = async (kind: string, name: string, publish: boolean) => {
    const id = (await mgr(a.userId, (q) => q(`select public.form_template_create($1, $2, 'Cleaning', $3, 'desc', $4::jsonb) as id`, [a.facilityId, kind, name, DEF])))[0]!.id as string;
    if (publish) await mgr(a.userId, (q) => q(`select public.form_template_publish($1)`, [id]));
    return id;
  };
  taskTemplate = await mk("task", "Handset wipe", true);
  inspectionTemplate = await mk("inspection", "Handset check", true);
  draftTemplate = await mk("task", "Draft task", false);
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`alter table public.task_events disable trigger task_events_no_change; alter table public.task_events disable trigger task_events_no_truncate;
                 delete from public.task_events;
                 alter table public.task_events enable trigger task_events_no_change; alter table public.task_events enable trigger task_events_no_truncate;
                 delete from public.task_occurrences; delete from public.task_schedules; delete from public.shifts;`);
});

describe("managing schedules", () => {
  it("a manager adds, changes, pauses and resumes a schedule, and each change is audited", async () => {
    const id = await create({ template: taskTemplate });
    expect((await db.query<Row>(`select title, mode, days_of_week from public.task_schedules where id = $1`, [id])).rows[0]).toMatchObject({ title: "Wipe handsets", mode: "time", days_of_week: [1, 2, 3, 4, 5, 6, 7] });
    await mgr(a.userId, (q) => q(`select public.update_task_schedule($1, 'Wipe all handsets', null, null, '07:00', '09:00', '{1,3,5}'::int[])`, [id]));
    expect((await db.query<Row>(`select title, start_time::text as s, days_of_week from public.task_schedules where id = $1`, [id])).rows[0]).toMatchObject({ title: "Wipe all handsets", s: "07:00:00", days_of_week: [1, 3, 5] });
    await mgr(a.userId, (q) => q(`select public.set_task_schedule_active($1, false)`, [id]));
    await mgr(a.userId, (q) => q(`select public.set_task_schedule_active($1, true)`, [id]));
    const log = (await db.query<{ detail: string }>(`select detail from public.audit_log where subject_id = $1 order by created_at, id`, [id])).rows.map((r) => r.detail);
    expect(log.join(" | ")).toMatch(/added.*changed.*paused.*resumed/);
  });

  it("a viewer, a manager of another organisation and a signed-out caller cannot manage schedules", async () => {
    await refuses(() => create({ user: VIEWER }), /not authori[sz]ed|permission/i);
    await refuses(() => create({ user: b.userId }), /not authori[sz]ed|permission/i);
    const id = await create();
    await refuses(() => mgr(b.userId, (q) => q(`select public.set_task_schedule_active($1, false)`, [id])), /not authori[sz]ed|permission/i);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.create_task_schedule($1, 'Hello there', null, 'time', null, '06:00', '07:00', '{1}'::int[])`, [a.facilityId])), /permission denied|not allowed|authenticated/i);
  });

  it("rejects bad input", async () => {
    await refuses(() => create({ title: "ab" }), /3 to 80/);
    await refuses(() => create({ mode: "shift", shift: "Nonexistent", start: null, due: null }), /shifts/);
    await refuses(() => create({ start: "06:00", due: "06:00" }), /different due time/);
    await refuses(() => create({ start: null, due: null }), /start time/);
    await refuses(() => create({ mode: "weekly" }), /how often/);
    await refuses(() => create({ days: [0, 8] }), /day of the week/);
    await refuses(() => create({ days: [] }), /day of the week/);
    await refuses(() => create({ template: inspectionTemplate }), /task template/);
    await refuses(() => create({ template: draftTemplate }), /published version/);
  });

  it("limits active schedules per facility to 50", async () => {
    for (let i = 0; i < 50; i += 1) await create({ title: `Task number ${i}` });
    await refuses(() => create({ title: "One too many" }), /up to 50/);
  });

  it("app roles have no direct write access to any task table", async () => {
    const id = await create();
    for (const sql of [`update public.task_schedules set title = 'Hacked' where id = '${id}'`, `delete from public.task_schedules`,
      `insert into public.task_occurrences (org_id, facility_id, schedule_id, occurrence_key, starts_at, due_at) values ('${a.orgId}', '${a.facilityId}', '${id}', 'time:2027-01-01', now(), now() + interval '1 hour')`,
      `update public.task_occurrences set status = 'done'`, `delete from public.task_events`]) {
      await refuses(() => mgr(a.userId, (q) => q(sql)), /permission denied|violates|append-only/i);
      await refuses(() => svc((q) => q(sql)), /permission denied|violates|append-only/i);
    }
  });
});

describe("generating occurrences", () => {
  it("creates today's timed occurrence once, with a created event, and a second run adds nothing", async () => {
    const id = await create();
    expect(await generate("2027-04-06 05:00")).toEqual({ created: 1, missed: 0 });
    expect(await generate("2027-04-06 05:00")).toEqual({ created: 0, missed: 0 });
    expect(await generate("2027-04-06 05:10")).toEqual({ created: 0, missed: 0 });
    const rows = await occs(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ occurrence_key: "time:2027-04-06", status: "open" });
    expect(new Date(rows[0]!.starts_at as string).toISOString()).toBe(new Date(await instant("2027-04-06 06:00")).toISOString());
    expect((await db.query(`select 1 from public.task_events where occurrence_id = $1 and kind = 'created'`, [rows[0]!.id])).rows).toHaveLength(1);
  });

  it("only looks 12 hours ahead", async () => {
    await create();
    expect(await generate("2027-04-05 12:00")).toEqual({ created: 0, missed: 0 });
    expect(await generate("2027-04-05 20:00")).toEqual({ created: 1, missed: 0 });
  });

  it("two simultaneous runs never double up (unique key)", async () => {
    const id = await create();
    await Promise.all([generate("2027-04-06 05:00"), generate("2027-04-06 05:00")]).catch(() => undefined);
    expect(await occs(id)).toHaveLength(1);
  });

  it("only creates occurrences on the chosen days of the week", async () => {
    const id = await create({ days: [1] }); // Monday only. 2027-04-06 is a Tuesday, 2027-04-05 a Monday
    expect(await generate("2027-04-06 05:00")).toEqual({ created: 0, missed: 0 });
    expect(await generate("2027-04-05 05:00")).toEqual({ created: 1, missed: 0 });
    expect((await occs(id))[0]!.occurrence_key).toBe("time:2027-04-05");
  });

  it("does not back-fill occurrences from before the schedule existed", async () => {
    const id = await create();
    await db.query(`update public.task_schedules set created_at = ($1::timestamp at time zone $2) where id = $3`, ["2027-04-06 07:30", TZ, id]);
    expect(await generate("2027-04-06 05:00")).toEqual({ created: 0, missed: 0 });
    expect(await generate("2027-04-06 06:45")).toEqual({ created: 0, missed: 0 }); // today's occurrence was due before the schedule existed
    expect(await generate("2027-04-07 05:30")).toEqual({ created: 1, missed: 0 });  // the next day's is fine
  });

  it("paused schedules generate nothing", async () => {
    const id = await create();
    await mgr(a.userId, (q) => q(`select public.set_task_schedule_active($1, false)`, [id]));
    expect(await generate("2027-04-06 05:00")).toEqual({ created: 0, missed: 0 });
  });

  it("marks open occurrences past their due time as missed, once, with an event", async () => {
    const id = await create();
    await generate("2027-04-06 05:00");
    expect(await generate("2027-04-06 06:59")).toEqual({ created: 0, missed: 0 });
    expect(await generate("2027-04-06 07:00")).toMatchObject({ missed: 1 });
    expect(await generate("2027-04-06 07:30")).toMatchObject({ missed: 0 });
    expect((await occs(id))[0]).toMatchObject({ status: "missed" });
    expect((await db.query(`select 1 from public.task_events where kind = 'missed'`)).rows).toHaveLength(1);
  });

  it("a timed task that runs past midnight is keyed to the day it starts", async () => {
    const id = await create({ start: "23:00", due: "01:00" });
    await generate("2027-04-06 22:30");
    await generate("2027-04-07 00:30"); // still the same occurrence
    const rows = await occs(id);
    expect(rows.map((r) => r.occurrence_key)).toContain("time:2027-04-06");
    expect(rows.filter((r) => r.occurrence_key === "time:2027-04-06")).toHaveLength(1);
    const r = rows.find((x) => x.occurrence_key === "time:2027-04-06")!;
    expect((new Date(r.due_at as string).getTime() - new Date(r.starts_at as string).getTime()) / 3600000).toBe(2);
  });
});

describe("shift tasks", () => {
  const shifts = async () => {
    await db.query(`insert into public.shifts (org_id, facility_id, name, starts_at, ends_at) values ($1, $2, 'Morning', '06:00', '14:00'), ($1, $2, 'Night', '22:00', '06:00')`, [a.orgId, a.facilityId]);
  };

  it("creates one occurrence per shift per day, taking times from the shift", async () => {
    await shifts();
    const id = await create({ mode: "shift", shift: "Morning", start: null, due: null });
    await generate("2027-04-06 05:30");
    await generate("2027-04-06 09:00");
    const rows = await occs(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.occurrence_key).toBe("shift:Morning:2027-04-06");
    expect(new Date(rows[0]!.due_at as string).toISOString()).toBe(new Date(await instant("2027-04-06 14:00")).toISOString());
  });

  it("an overnight shift is one occurrence, still open after midnight and keyed to the day it started", async () => {
    await shifts();
    const id = await create({ mode: "shift", shift: "Night", start: null, due: null });
    await generate("2027-04-06 21:00");
    await generate("2027-04-07 02:00");
    await generate("2027-04-07 05:59");
    const rows = (await occs(id)).filter((r) => r.occurrence_key === "shift:Night:2027-04-06");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("open");
    expect((await generate("2027-04-07 06:00")).missed).toBe(1);
  });

  it("the overnight shift is 9 hours long when the clocks go back, and 7 when they go forward", async () => {
    await shifts();
    const id = await create({ mode: "shift", shift: "Night", start: null, due: null });
    await generate("2027-04-03 21:00"); // clocks go back at 3am on Sunday 4 April 2027
    await generate("2027-10-02 21:00"); // clocks go forward at 2am on Sunday 3 October 2027
    const hrs = (r: Row) => (new Date(r.due_at as string).getTime() - new Date(r.starts_at as string).getTime()) / 3600000;
    const rows = await occs(id);
    expect(hrs(rows.find((r) => r.occurrence_key === "shift:Night:2027-04-03")!)).toBe(9);
    expect(hrs(rows.find((r) => r.occurrence_key === "shift:Night:2027-10-02")!)).toBe(7);
  });

  it("a timed task is on the local clock across a daylight-saving change: no duplicate and no missing day", async () => {
    const id = await create({ start: "09:00", due: "10:00" });
    for (const d of ["2027-04-02", "2027-04-03", "2027-04-04", "2027-04-05"]) { await generate(`${d} 08:00`); await generate(`${d} 08:30`); }
    const rows = await occs(id);
    expect(rows.map((r) => r.occurrence_key)).toEqual(["time:2027-04-02", "time:2027-04-03", "time:2027-04-04", "time:2027-04-05"]);
    const hoursFromUtc = rows.map((r) => new Date(r.starts_at as string).getUTCHours());
    expect(hoursFromUtc).toEqual([22, 22, 23, 23]); // 09:00 AEDT = 22:00Z the day before, 09:00 AEST = 23:00Z
  });

  it("a shift that has been renamed or removed generates nothing and breaks nothing", async () => {
    await shifts();
    const id = await create({ mode: "shift", shift: "Morning", start: null, due: null });
    await db.query(`delete from public.shifts where name = 'Morning'`);
    expect(await generate("2027-04-06 05:30")).toEqual({ created: 0, missed: 0 });
    expect(await occs(id)).toHaveLength(0);
  });

  it("two facilities in different organisations never see each other's occurrences", async () => {
    const own = await create();
    await generate("2027-04-06 05:00");
    expect(await mgr(a.userId, (q) => q(`select id from public.task_occurrences`))).toHaveLength(1);
    expect(await mgr(b.userId, (q) => q(`select id from public.task_occurrences`))).toHaveLength(0);
    expect(await mgr(b.userId, (q) => q(`select id from public.task_schedules`))).toHaveLength(0);
    expect(await mgr(b.userId, (q) => q(`select id from public.task_events`))).toHaveLength(0);
    expect(await mgr(VIEWER, (q) => q(`select id from public.task_occurrences where schedule_id = $1`, [own]))).toHaveLength(1);
  });
});

describe("generation is for the scheduler only", () => {
  it("signed-in managers and signed-out callers cannot run it", async () => {
    await refuses(() => mgr(a.userId, (q) => q(`select public.generate_task_occurrences()`)), /permission denied/i);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.generate_task_occurrences()`)), /permission denied/i);
  });
});

describe("skipping one occurrence", () => {
  it("a manager skips an open task with a reason; it cannot be skipped twice; the ledger and audit record it", async () => {
    await create();
    await generate("2027-04-06 05:00");
    const occ = (await occs())[0]!.id as string;
    await refuses(() => mgr(a.userId, (q) => q(`select public.skip_task_occurrence($1, 'x')`, [occ])), /3 to 200/);
    await mgr(a.userId, (q) => q(`select public.skip_task_occurrence($1, 'Unit closed for painting')`, [occ]));
    expect((await occs())[0]).toMatchObject({ status: "skipped" });
    expect((await db.query<Row>(`select detail from public.task_events where kind = 'skipped'`)).rows[0]).toMatchObject({ detail: "Unit closed for painting" });
    await refuses(() => mgr(a.userId, (q) => q(`select public.skip_task_occurrence($1, 'Again please')`, [occ])), /no longer open/);
    expect((await generate("2027-04-06 08:00")).missed).toBe(0); // a skipped task is not later marked missed
  });

  it("a missed task cannot be skipped, and other organisations and viewers cannot skip", async () => {
    await create();
    await generate("2027-04-06 05:00");
    const occ = (await occs())[0]!.id as string;
    await refuses(() => mgr(b.userId, (q) => q(`select public.skip_task_occurrence($1, 'Not mine')`, [occ])), /not authori[sz]ed|permission/i);
    await refuses(() => mgr(VIEWER, (q) => q(`select public.skip_task_occurrence($1, 'Viewer try')`, [occ])), /not authori[sz]ed|permission/i);
    await generate("2027-04-06 07:30");
    await refuses(() => mgr(a.userId, (q) => q(`select public.skip_task_occurrence($1, 'Too late now')`, [occ])), /no longer open/);
  });

  it("events cannot be changed or removed by anyone", async () => {
    await create();
    await generate("2027-04-06 05:00");
    await refuses(() => db.query(`update public.task_events set detail = 'x'`), /append-only/i);
    await refuses(() => db.query(`delete from public.task_events`), /append-only/i);
    await refuses(() => db.query(`truncate public.task_events`), /append-only|cannot truncate/i);
  });
});

void at;
