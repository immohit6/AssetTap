/**
 * Stage 5 part 3 (migration 20270105000400): manager alerts for recurring tasks. Real migrations on PGlite.
 * Opt-in per schedule, queued once per person however often the sweep runs, owners only for the escalation, respects the facility's alerts switch,
 * ignores old tasks, never leaks names or answers, and never reaches another organisation.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
type Row = Record<string, unknown>;
const FM = "eeeeeeee-0000-4000-8000-0000000000f1";
const VIEWER = "eeeeeeee-0000-4000-8000-0000000000e1";
const mgr = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const sweep = (at = new Date()) => withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: Row }>(`select public.task_sweep($1) as r`, [at.toISOString()])).rows[0]!.r);
const outbox = async (kind?: string) => (await db.query<Row>(`select kind, recipient_email, payload, dedupe_key from public.notification_outbox where kind like 'task_%' ${kind ? `and kind = '${kind}'` : ""} order by kind, recipient_email`)).rows;
let seq = 0;

/** A schedule with the given alert settings and one occurrence: started `startedMin` ago, due in `dueInMin` (negative = already past due). */
const mk = async (o: { remind?: number | null; missed?: boolean; startedMin?: number; dueInMin?: number; org?: Org; status?: string } = {}) => {
  const org = o.org ?? a;
  const s = (await db.query<{ id: string }>(`insert into public.task_schedules (org_id, facility_id, title, mode, start_time, due_time, remind_minutes, alert_missed)
    values ($1, $2, 'Wipe handsets', 'time', '06:00', '07:00', $3, $4) returning id`, [org.orgId, org.facilityId, o.remind ?? null, o.missed ?? false])).rows[0]!.id;
  return (await db.query<{ id: string }>(`insert into public.task_occurrences (org_id, facility_id, schedule_id, occurrence_key, starts_at, due_at, status)
    values ($1, $2, $3, $4, now() - ($5 || ' minutes')::interval, now() + ($6 || ' minutes')::interval, $7) returning id`,
    [org.orgId, org.facilityId, s, `time:k${++seq}`, String(o.startedMin ?? 60), String(o.dueInMin ?? 20), o.status ?? "open"])).rows[0]!.id;
};

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  await db.query(`update public.facilities set alerts_enabled = true, escalate_after_minutes = 120`);
  for (const [id, email, role] of [[a.userId, "owner-a@example.test", null], [b.userId, "owner-b@example.test", null], [FM, "fm@example.test", "facility_manager"], [VIEWER, "viewer@example.test", "viewer"]] as const) {
    await db.query(`insert into auth.users (id, email) values ($1, $2) on conflict (id) do update set email = excluded.email`, [id, email]);
    if (role) {
      await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [id, a.orgId, role]);
      if (role === "facility_manager") await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [id, a.orgId, a.facilityId]);
    }
  }
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.notification_outbox; delete from public.task_occurrences; delete from public.task_schedules; update public.facilities set alerts_enabled = true, escalate_after_minutes = 120;`);
});

describe("setting alerts on a schedule", () => {
  it("a manager sets and clears them; it is audited; bad input and outsiders are refused", async () => {
    const o = await mk();
    const sched = (await db.query<{ schedule_id: string }>(`select schedule_id from public.task_occurrences where id = $1`, [o])).rows[0]!.schedule_id;
    await mgr(a.userId, (q) => q(`select public.set_task_schedule_alerts($1, 30, true)`, [sched]));
    expect((await db.query<Row>(`select remind_minutes, alert_missed from public.task_schedules where id = $1`, [sched])).rows[0]).toMatchObject({ remind_minutes: 30, alert_missed: true });
    await mgr(a.userId, (q) => q(`select public.set_task_schedule_alerts($1, null, false)`, [sched]));
    expect((await db.query<Row>(`select remind_minutes, alert_missed from public.task_schedules where id = $1`, [sched])).rows[0]).toMatchObject({ remind_minutes: null, alert_missed: false });
    expect((await db.query(`select 1 from public.audit_log where subject_id = $1 and detail like 'Task alerts changed%'`, [sched])).rows).toHaveLength(2);
    await expect(mgr(a.userId, (q) => q(`select public.set_task_schedule_alerts($1, 2, false)`, [sched]))).rejects.toThrow(/between 5 minutes and 8 hours/);
    await expect(mgr(a.userId, (q) => q(`select public.set_task_schedule_alerts($1, 999, false)`, [sched]))).rejects.toThrow(/between 5 minutes and 8 hours/);
    await expect(mgr(b.userId, (q) => q(`select public.set_task_schedule_alerts($1, 30, true)`, [sched]))).rejects.toThrow(/not authori[sz]ed|permission/i);
    await expect(mgr(VIEWER, (q) => q(`select public.set_task_schedule_alerts($1, 30, true)`, [sched]))).rejects.toThrow(/not authori[sz]ed|permission/i);
  });
  it("only the server can run the sweep", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      await expect(withRole(db, role, role === "authenticated" ? a.userId : null, (tx) => tx.query(`select public.task_sweep()`))).rejects.toThrow(/permission denied/i);
    }
  });
});

describe("the heads-up (not started, due soon)", () => {
  it("is queued once for owners and facility managers, however often the sweep runs", async () => {
    await mk({ remind: 30, dueInMin: 20 });
    expect(await sweep()).toMatchObject({ reminders: 2 });
    expect(await sweep()).toMatchObject({ reminders: 0 });
    const rows = await outbox("task_reminder");
    expect(rows.map((r) => r.recipient_email)).toEqual(["fm@example.test", "owner-a@example.test"]);
    expect(rows[0]!.payload).toMatchObject({ task_title: "Wipe handsets" });
  });
  it("is not sent too early, after the due time, once someone has claimed it, or when it is not opted in", async () => {
    await mk({ remind: 30, dueInMin: 90 });
    await mk({ remind: 30, dueInMin: -5, startedMin: 100 });
    await mk({ remind: null, dueInMin: 10 });
    const claimed = await mk({ remind: 30, dueInMin: 10 });
    const staff = (await db.query<{ id: string }>(`select id from public.staff where facility_id = $1 limit 1`, [a.facilityId])).rows[0]!.id;
    await db.query(`update public.task_occurrences set claimed_by = $1, claimed_at = now(), claim_expires_at = now() + interval '1 hour' where id = $2`, [staff, claimed]);
    expect(await sweep()).toMatchObject({ reminders: 0 });
    // a claim that has lapsed no longer counts
    await db.query(`update public.task_occurrences set claim_expires_at = now() - interval '1 minute' where id = $1`, [claimed]);
    expect(await sweep()).toMatchObject({ reminders: 2 });
  });
});

describe("missed and escalation", () => {
  it("a missed task alerts managers once; escalation goes to owners only, and only after the facility's escalation time", async () => {
    await mk({ missed: true, dueInMin: -10, startedMin: 70, status: "missed" });
    expect(await sweep()).toMatchObject({ missed: 2, escalations: 0 });
    expect(await sweep()).toMatchObject({ missed: 0 });
    expect((await outbox("task_missed")).map((r) => r.recipient_email)).toEqual(["fm@example.test", "owner-a@example.test"]);
    const later = new Date(Date.now() + 121 * 60_000);
    expect(await sweep(later)).toMatchObject({ escalations: 1 });
    expect(await sweep(later)).toMatchObject({ escalations: 0 });
    expect((await outbox("task_escalation")).map((r) => r.recipient_email)).toEqual(["owner-a@example.test"]);
  });
  it("also catches a task that is past due but the scheduler has not yet marked missed", async () => {
    await mk({ missed: true, dueInMin: -1, startedMin: 61, status: "open" });
    expect(await sweep()).toMatchObject({ missed: 2 });
  });
  it("finished, skipped and old tasks send nothing", async () => {
    await mk({ missed: true, dueInMin: -10, startedMin: 70, status: "done" });
    await mk({ missed: true, dueInMin: -10, startedMin: 70, status: "skipped" });
    await mk({ missed: true, dueInMin: -60 * 30, startedMin: 60 * 31, status: "missed" }); // due 30 hours ago
    expect(await sweep()).toEqual({ reminders: 0, missed: 0, escalations: 0 });
  });
  it("sends nothing when the facility's alerts are switched off, or when a person has not got an e-mail address", async () => {
    await mk({ missed: true, dueInMin: -10, startedMin: 70, status: "missed" });
    await db.query(`update public.facilities set alerts_enabled = false`);
    expect(await sweep()).toMatchObject({ missed: 0 });
    await db.query(`update public.facilities set alerts_enabled = true`);
    await db.query(`update auth.users set email = null where id = $1`, [FM]);
    expect(await sweep()).toMatchObject({ missed: 1 });
    await db.query(`update auth.users set email = 'fm@example.test' where id = $1`, [FM]);
  });
  it("never reaches another organisation, and carries no names, notes or answers", async () => {
    await mk({ missed: true, dueInMin: -10, startedMin: 70, status: "missed" });
    await mk({ missed: true, dueInMin: -10, startedMin: 70, status: "missed", org: b });
    await sweep();
    const rows = await outbox("task_missed");
    expect(rows.filter((r) => r.recipient_email === "owner-b@example.test")).toHaveLength(1);
    expect(rows.filter((r) => String((r.payload as Row).facility_name) !== "" && r.recipient_email === "owner-a@example.test")).toHaveLength(1);
    for (const r of rows) expect(Object.keys(r.payload as Row).sort()).toEqual(["due_at", "facility_name", "minutes_overdue", "task_title", "timezone"]);
    await expect(mgr(a.userId, (q) => q(`select id from public.notification_outbox`))).rejects.toThrow(/permission denied/i); // the queue is closed to signed-in users
  });
});
