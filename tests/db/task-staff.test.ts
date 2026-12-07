/**
 * Stage 5 part 2 (migration 20270105000300): staff see, claim, release and complete recurring tasks.
 * Real migrations on PGlite. Place proof (kiosk or QR label), Employee ID + PIN with the shared sign-in counters, claim rules and expiry,
 * idempotent completion, late completion, form answers, isolation between facilities and append-only history.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, makeKiosk, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
let kiosk = "";
let kioskB = "";
type Row = Record<string, unknown>;
type R = { ok: boolean; code?: string; message?: string; [k: string]: unknown };
const mgr = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const svc = <T,>(fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const alex = () => a.staff[0]!;
const sam = () => a.staff[1]!;
const DEF = JSON.stringify({ fields: [{ key: "done", label: "Done", type: "yes_no", required: true }] });
let templateId = "";

/** A started schedule + occurrence, made directly (the generator is tested separately) with times relative to the real clock. */
const mk = async (o: { template?: boolean; startedMinAgo?: number; dueInMin?: number; org?: Org } = {}) => {
  const org = o.org ?? a;
  const s = (await db.query<{ id: string }>(`insert into public.task_schedules (org_id, facility_id, title, template_id, mode, start_time, due_time)
    values ($1, $2, 'Wipe handsets', $3, 'time', '06:00', '07:00') returning id`, [org.orgId, org.facilityId, o.template ? templateId : null])).rows[0]!.id;
  const k = `time:${Math.random().toString(36).slice(2, 10)}`;
  return (await db.query<{ id: string }>(`insert into public.task_occurrences (org_id, facility_id, schedule_id, occurrence_key, starts_at, due_at)
    values ($1, $2, $3, $4, now() - ($5 || ' minutes')::interval, now() + ($6 || ' minutes')::interval) returning id`,
    [org.orgId, org.facilityId, s, k, String(o.startedMinAgo ?? 30), String(o.dueInMin ?? 30)])).rows[0]!.id;
};
const act = (occ: string, action: string, o: { who?: { ref: string; hash: string }; answers?: unknown; note?: string | null; kioskId?: string | null; qr?: string | null; source?: string } = {}) =>
  svc(async (q) => (await q(`select public.task_act($1, $2::uuid, $3, $4, $5, $6::uuid, $7, $8::jsonb, $9) as r`, [
    o.qr ?? null, o.kioskId === undefined ? (o.qr ? null : kiosk) : o.kioskId, (o.who ?? alex()).ref, (o.who ?? alex()).hash, o.source ?? "src:test", occ, action, JSON.stringify(o.answers ?? {}), o.note ?? null]))[0]!.r as R);
const list = (o: { qr?: string; kioskId?: string | null } = {}) => svc(async (q) => (await q(`select public.task_list_open($1, $2::uuid) as r`, [o.qr ?? null, o.kioskId === undefined ? (o.qr ? null : kiosk) : o.kioskId]))[0]!.r as R & { tasks: Row[] });

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  kiosk = await makeKiosk(db, a, "1");
  kioskB = await makeKiosk(db, b, "2");
  templateId = (await mgr(a.userId, (q) => q(`select public.form_template_create($1, 'task', 'Cleaning', 'Handset wipe', 'desc', $2::jsonb) as id`, [a.facilityId, DEF])))[0]!.id as string;
  await mgr(a.userId, (q) => q(`select public.form_template_publish($1)`, [templateId]));
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.pin_attempts;
    alter table public.task_events disable trigger task_events_no_change; alter table public.task_events disable trigger task_events_no_truncate;
    alter table public.task_completions disable trigger task_completions_no_change; alter table public.task_completions disable trigger task_completions_no_truncate;
    delete from public.task_completions; delete from public.task_events; delete from public.task_occurrences; delete from public.task_schedules;
    alter table public.task_events enable trigger task_events_no_change; alter table public.task_events enable trigger task_events_no_truncate;
    alter table public.task_completions enable trigger task_completions_no_change; alter table public.task_completions enable trigger task_completions_no_truncate;`);
});

describe("seeing the open tasks", () => {
  it("lists started tasks from a kiosk or from any QR label of the facility, with no names", async () => {
    const o = await mk();
    await mk({ startedMinAgo: -60, dueInMin: 120 }); // not started yet
    for (const via of [{}, { qr: a.assets[0]!.qr }]) {
      const r = await list(via);
      expect(r.ok).toBe(true);
      expect(r.tasks).toHaveLength(1);
      expect(r.tasks[0]).toMatchObject({ id: o, title: "Wipe handsets", claimed: false, overdue: false });
    }
  });
  it("a bad place, two proofs, or none gives nothing; another facility's tablet sees none of these tasks", async () => {
    await mk();
    expect((await list({ qr: "nope" })).ok).toBe(false);
    expect((await list({ qr: a.assets[0]!.qr, kioskId: kiosk })).ok).toBe(false);
    expect((await list({ kioskId: null })).ok).toBe(false);
    expect((await list({ kioskId: kioskB })).tasks).toHaveLength(0);
    expect((await list({ qr: b.assets[0]!.qr })).tasks).toHaveLength(0);
  });
  it("a revoked tablet no longer works", async () => {
    await mk();
    await mgr(a.userId, (q) => q(`select public.revoke_kiosk($1)`, [kiosk]));
    expect((await list()).ok).toBe(false);
    await db.query(`update public.kiosks set revoked_at = null where id = $1`, [kiosk]);
  });
});

describe("sign-in", () => {
  it("a wrong PIN does nothing and counts against the sign-in limits", async () => {
    const o = await mk();
    const r = await act(o, "claim", { who: { ref: alex().ref, hash: "0".repeat(64) } });
    expect(r).toMatchObject({ ok: false, code: "invalid_pin" });
    expect((await db.query(`select 1 from public.pin_attempts where success = false`)).rows.length).toBeGreaterThan(0);
    expect((await db.query<Row>(`select claimed_by from public.task_occurrences where id = $1`, [o])).rows[0]!.claimed_by).toBeNull();
  });
  it("repeated wrong PINs lock the person out of tasks too", async () => {
    const o = await mk();
    let last: R = { ok: true };
    for (let i = 0; i < 8; i += 1) last = await act(o, "claim", { who: { ref: alex().ref, hash: "0".repeat(64) } });
    expect(last.ok).toBe(false);
    expect((await act(o, "claim")).ok).toBe(false); // right PIN now refused while locked
  });
  it("someone from another facility cannot act on these tasks", async () => {
    const o = await mk();
    expect((await act(o, "claim", { who: b.staff[0]! })).ok).toBe(false);
    expect((await act(o, "claim", { kioskId: kioskB })).ok).toBe(false); // the person is not signed up at that facility
    expect((await act(o, "claim", { who: b.staff[0]!, kioskId: kioskB })).code).toBe("task_unknown"); // a real person there still cannot reach this task
  });
  it("only the server can call these functions", async () => {
    const o = await mk();
    for (const role of ["anon", "authenticated"] as const) {
      await expect(withRole(db, role, role === "authenticated" ? a.userId : null, (tx) => tx.query(`select public.task_act(null, null, 'x', $1, 's', $2::uuid, 'claim')`, ["0".repeat(64), o]))).rejects.toThrow(/permission denied/i);
      await expect(withRole(db, role, role === "authenticated" ? a.userId : null, (tx) => tx.query(`select public.task_list_open(null, null)`))).rejects.toThrow(/permission denied/i);
    }
  });
});

describe("claiming", () => {
  it("a claim is recorded; a second person is refused; the holder can release and then the other can claim", async () => {
    const o = await mk();
    expect(await act(o, "claim")).toMatchObject({ ok: true, claimed: true });
    expect((await list()).tasks[0]).toMatchObject({ claimed: true });
    const r = await act(o, "claim", { who: sam() });
    expect(r).toMatchObject({ ok: false, code: "task_claimed" });
    expect(String(r.message)).toContain(alex().name);
    expect(await act(o, "release", { who: sam() })).toMatchObject({ ok: false, code: "task_claimed" });
    expect(await act(o, "release")).toMatchObject({ ok: true, released: true });
    expect(await act(o, "release")).toMatchObject({ ok: false, code: "task_not_yours" });
    expect(await act(o, "claim", { who: sam() })).toMatchObject({ ok: true });
    expect((await db.query<Row>(`select kind from public.task_events where occurrence_id = $1 order by created_at, id`, [o])).rows.map((r) => r.kind)).toEqual(["claimed", "released", "claimed"]);
  });
  it("a claim lapses after 2 hours, so a forgotten claim never blocks the work", async () => {
    const o = await mk();
    await act(o, "claim");
    await db.query(`update public.task_occurrences set claim_expires_at = now() - interval '1 minute' where id = $1`, [o]);
    expect((await list()).tasks[0]).toMatchObject({ claimed: false });
    expect(await act(o, "claim", { who: sam() })).toMatchObject({ ok: true });
  });
  it("cannot claim a task that has not started or has been missed", async () => {
    const early = await mk({ startedMinAgo: -30, dueInMin: 90 });
    expect(await act(early, "claim")).toMatchObject({ ok: false, code: "task_not_started" });
    const late = await mk();
    await db.query(`update public.task_occurrences set status = 'missed' where id = $1`, [late]);
    expect(await act(late, "claim")).toMatchObject({ ok: false, code: "task_closed" });
  });
  it("a task of another facility cannot be claimed by guessing its id", async () => {
    const other = await mk({ org: b });
    expect(await act(other, "claim")).toMatchObject({ ok: false, code: "task_unknown" });
  });
});

describe("completing", () => {
  it("completes a task, records who and when, and a repeat by the same person changes nothing", async () => {
    const o = await mk();
    expect(await act(o, "complete", { note: "All clean" })).toMatchObject({ ok: true, completed: true, late: false });
    expect((await db.query<Row>(`select status from public.task_occurrences where id = $1`, [o])).rows[0]).toMatchObject({ status: "done" });
    expect((await db.query<Row>(`select staff_id, note, late from public.task_completions where occurrence_id = $1`, [o])).rows[0]).toMatchObject({ staff_id: alex().id, note: "All clean", late: false });
    expect(await act(o, "complete")).toMatchObject({ ok: true, already: true });
    expect((await db.query(`select 1 from public.task_completions`)).rows).toHaveLength(1);
    expect((await db.query(`select 1 from public.task_events where kind = 'completed'`)).rows).toHaveLength(1);
    expect(await act(o, "complete", { who: sam() })).toMatchObject({ ok: false, code: "task_closed" });
    expect((await list()).tasks).toHaveLength(0);
  });
  it("cannot complete a task someone else is holding, but can once their claim lapses", async () => {
    const o = await mk();
    await act(o, "claim", { who: sam() });
    expect(await act(o, "complete")).toMatchObject({ ok: false, code: "task_claimed" });
    await db.query(`update public.task_occurrences set claim_expires_at = now() - interval '1 second' where id = $1`, [o]);
    expect(await act(o, "complete")).toMatchObject({ ok: true });
  });
  it("a task just marked missed can still be completed, and is recorded as late", async () => {
    const o = await mk({ startedMinAgo: 90, dueInMin: -10 });
    await db.query(`update public.task_occurrences set status = 'missed' where id = $1`, [o]);
    expect(await act(o, "complete")).toMatchObject({ ok: true, late: true });
    expect((await db.query<Row>(`select late from public.task_completions`)).rows[0]).toMatchObject({ late: true });
    expect((await db.query<Row>(`select detail from public.task_events where kind = 'completed'`)).rows[0]).toMatchObject({ detail: "late" });
  });
  it("cannot complete a skipped task", async () => {
    const o = await mk();
    await mgr(a.userId, (q) => q(`select public.skip_task_occurrence($1, 'Unit closed')`, [o]));
    expect(await act(o, "complete")).toMatchObject({ ok: false, code: "task_closed" });
  });
  it("checks the form answers when the task has a form, and keeps them", async () => {
    const o = await mk({ template: true });
    expect(await act(o, "complete", { answers: {} })).toMatchObject({ ok: false, code: "answers_invalid" });
    expect(await act(o, "complete", { answers: { done: "maybe" } })).toMatchObject({ ok: false, code: "answers_invalid" });
    expect((await list()).tasks[0]!.definition).toBeTruthy();
    expect(await act(o, "complete", { answers: { done: true } })).toMatchObject({ ok: true });
    expect((await db.query<Row>(`select answers from public.task_completions`)).rows[0]!.answers).toEqual({ done: true });
  });
  it("a task with no form stores no answers even if some are sent", async () => {
    const o = await mk();
    await act(o, "complete", { answers: { anything: "x" } });
    expect((await db.query<Row>(`select answers from public.task_completions`)).rows[0]!.answers).toEqual({});
  });
  it("a person whose access was switched off cannot complete", async () => {
    const o = await mk();
    await db.query(`update public.staff set active = false where id = $1`, [sam().id]);
    expect((await act(o, "complete", { who: sam() })).ok).toBe(false);
    await db.query(`update public.staff set active = true where id = $1`, [sam().id]);
  });
});

describe("records", () => {
  it("completions and events are append-only and read-only for app roles; managers of other organisations see none", async () => {
    const o = await mk();
    await act(o, "complete");
    for (const sql of [`update public.task_completions set note = 'x'`, `delete from public.task_completions`, `truncate public.task_completions`, `update public.task_events set detail = 'x'`]) {
      await expect(db.query(sql)).rejects.toThrow(/append-only|cannot truncate/i);
    }
    for (const sql of [`insert into public.task_completions (org_id, facility_id, occurrence_id, staff_id, late) values ('${a.orgId}', '${a.facilityId}', '${o}', '${alex().id}', false)`, `update public.task_occurrences set status = 'open'`]) {
      await expect(mgr(a.userId, (q) => q(sql))).rejects.toThrow(/permission denied/i);
      await expect(svc((q) => q(sql))).rejects.toThrow(/permission denied/i);
    }
    expect(await mgr(a.userId, (q) => q(`select id from public.task_completions`))).toHaveLength(1);
    expect(await mgr(b.userId, (q) => q(`select id from public.task_completions`))).toHaveLength(0);
  });
});
