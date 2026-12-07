/**
 * Stage 7 part 1 (migration 20270107000100): the read-only operations report. Real migrations on PGlite.
 * Historical rows are seeded directly (with triggers and foreign keys switched off for the seeding only) so the counts can be checked exactly.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";
import { randomUUID } from "node:crypto";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
type Row = Record<string, unknown>;
const VIEWER = "eeeeeeee-0000-4000-8000-0000000000e1";
const FROM = "2027-03-01T00:00:00Z";
const TO = "2027-04-01T00:00:00Z";
const IN = (d: string) => `2027-03-${d}T10:00:00Z`;
const report = (user: string, fac: string, from = FROM, to = TO) =>
  withRole(db, "authenticated", user, async (tx) => (await tx.query<{ r: Row }>(`select public.operations_report($1, $2, $3) as r`, [fac, from, to])).rows[0]!.r) as Promise<Record<string, Record<string, unknown>>>;
const staff = () => a.staff[0]!.id;
let planId = "";
let schedId = "";

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`insert into auth.users (id, email) values ($1, 'viewer@example.test')`, [VIEWER]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [VIEWER, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [VIEWER, a.orgId, a.facilityId]);
  const asset = a.assets[0]!.id;
  await db.exec(`set session_replication_role = replica`);
  planId = randomUUID(); schedId = randomUUID();
  await db.query(`insert into public.maintenance_plans (id, org_id, facility_id, asset_id, title, interval_days, next_due_at, plan_type) values ($1, $2, $3, $4, 'Phone service', 30, now(), 'service')`, [planId, a.orgId, a.facilityId, asset]);
  const runs: string[] = [];
  for (const [day, outcome, secs] of [["03", "pass", 60], ["05", "pass", 120], ["07", "fail", 30], ["09", "pass", 10]] as const) {
    const id = randomUUID(); if (day !== "09") runs.push(id);
    await db.query(`insert into public.inspection_runs (id, org_id, facility_id, plan_id, asset_id, staff_id, session_id, template_version_id, qr_verified, started_at, finished_at, duration_seconds, outcome, answers)
      values ($1, $2, $3, $4, $5, $6, $7, $8, true, $9::timestamptz - interval '1 minute', $9, $10, $11, '{}')`,
      [id, a.orgId, a.facilityId, planId, asset, staff(), randomUUID(), randomUUID(), day === "09" ? "2027-04-09T10:00:00Z" : IN(day), secs, outcome]);
  }
  await db.query(`insert into public.inspection_flags (org_id, facility_id, run_id, kind, detail) values ($1, $2, $3, 'too_fast', 'x')`, [a.orgId, a.facilityId, runs[0]]);
  await db.query(`insert into public.inspection_verifications (org_id, facility_id, run_id, decision, verified_by) values ($1, $2, $3, 'verified', $4)`, [a.orgId, a.facilityId, runs[1], a.userId]);
  await db.query(`insert into public.inspection_verifications (org_id, facility_id, run_id, decision, note, verified_by) values ($1, $2, $3, 'not_accepted', 'photo unclear', $4)`, [a.orgId, a.facilityId, runs[2], a.userId]);
  for (const [by, at] of [[a.userId, IN("11")], [a.userId, IN("12")], [null, IN("13")]] as const) {
    await db.query(`insert into public.maintenance_records (org_id, facility_id, plan_id, asset_id, result, done_by, done_at) values ($1, $2, $3, $4, 'pass', $5, $6)`, [a.orgId, a.facilityId, planId, asset, by, at]);
  }
  await db.query(`insert into public.task_schedules (id, org_id, facility_id, title, mode, start_time, due_time) values ($1, $2, $3, 'Wipe handsets', 'time', '06:00', '07:00')`, [schedId, a.orgId, a.facilityId]);
  const occ = async (day: string, status: string, late?: boolean) => {
    const id = randomUUID();
    await db.query(`insert into public.task_occurrences (id, org_id, facility_id, schedule_id, occurrence_key, starts_at, due_at, status) values ($1, $2, $3, $4, $5, $6::timestamptz - interval '1 hour', $6, $7)`,
      [id, a.orgId, a.facilityId, schedId, `time:2027-03-${day}-${status}`, day === "99" ? "2027-04-05T10:00:00Z" : IN(day), status]);
    if (status === "done") await db.query(`insert into public.task_completions (org_id, facility_id, occurrence_id, staff_id, late) values ($1, $2, $3, $4, $5)`, [a.orgId, a.facilityId, id, staff(), late === true]);
  };
  await occ("02", "done", false); await occ("03", "done", true); await occ("04", "missed"); await occ("05", "skipped"); await occ("06", "open"); await occ("99", "missed");
  const hold = async (sev: string, placed: string, released: string | null) => {
    await db.query(`insert into public.asset_holds (org_id, facility_id, asset_id, severity, reason, placed_by, placed_at, status, released_by, released_at, release_note, release_evidence)
      values ($1, $2, $3, $4, 'reason', $5, $6, $7, $8, $9, $10, $11)`,
      [a.orgId, a.facilityId, a.assets[(["minor", "major", "safety", "old"].indexOf(sev)) % 3]!.id, sev === "old" ? "minor" : sev, a.userId, placed, released ? "released" : "open", released ? a.userId : null, released, released ? "Checked and fine now" : null, released ? "manager_note" : null]);
  };
  await hold("minor", IN("04"), "2027-03-04T20:00:00Z"); await hold("major", IN("06"), null); await hold("safety", IN("08"), null); await hold("old", "2027-02-01T10:00:00Z", "2027-02-02T10:00:00Z");
  const job = async (status: string, created: string, completed: string | null, asset: string) => {
    await db.query(`insert into public.jobs (org_id, facility_id, asset_id, kind, title, status, created_at, completed_at) values ($1, $2, $3, 'repair', 'Fix', $4, $5, $6)`, [a.orgId, a.facilityId, asset, status, created, completed]);
  };
  await job("done", IN("02"), IN("03"), a.assets[0]!.id); await job("open", IN("04"), null, a.assets[1]!.id); await job("done", "2027-02-01T10:00:00Z", "2027-02-02T10:00:00Z", a.assets[2]!.id);
  // another organisation's activity, which must never show up
  await db.query(`insert into public.inspection_runs (org_id, facility_id, plan_id, asset_id, staff_id, session_id, template_version_id, qr_verified, started_at, finished_at, duration_seconds, outcome, answers)
    values ($1, $2, $3, $4, $5, $6, $7, true, $8, $8, 5, 'pass', '{}')`, [b.orgId, b.facilityId, randomUUID(), b.assets[0]!.id, b.staff[0]!.id, randomUUID(), randomUUID(), IN("03")]);
  await db.exec(`set session_replication_role = origin`);
});
afterAll(async () => { await db.close(); });

describe("operations report", () => {
  it("counts inspections, flags and verifications in the range, and splits them by plan", async () => {
    const r = (await report(a.userId, a.facilityId)).inspections as Row;
    expect(r).toMatchObject({ runs: 3, passed: 2, failed: 1, avg_seconds: 70, flagged_runs: 1, verified: 1, not_accepted: 1, manager_records: 2 });
    expect(r.by_plan).toEqual([{ title: "Phone service", plan_type: "service", runs: 3, passed: 2, failed: 1 }]);
  });
  it("counts tasks by the time they were due, with late completions separate", async () => {
    const t = (await report(a.userId, a.facilityId)).tasks as Row;
    expect(t).toMatchObject({ total: 5, done: 2, done_late: 1, missed: 1, skipped: 1, open: 1 });
    expect(t.by_schedule).toEqual([{ title: "Wipe handsets", total: 5, done: 2, done_late: 1, missed: 1, skipped: 1 }]);
  });
  it("counts quarantines placed, released and still open, with the average time held", async () => {
    const q = (await report(a.userId, a.facilityId)).quarantine as Row;
    expect(q).toMatchObject({ placed: 3, released: 1, open_now: 2, minor: 1, major: 1, safety: 1, avg_hours_held: 10 });
  });
  it("counts jobs opened and done in the range, and jobs open now", async () => {
    expect((await report(a.userId, a.facilityId)).jobs).toMatchObject({ opened: 2, done: 1, open_now: 1 });
  });
  it("another range sees only its own activity", async () => {
    const r = await report(a.userId, a.facilityId, "2027-04-01T00:00:00Z", "2027-05-01T00:00:00Z");
    expect(r.inspections).toMatchObject({ runs: 1 });
    expect(r.tasks).toMatchObject({ total: 1, missed: 1 });
    expect(r.quarantine).toMatchObject({ placed: 0 });
  });
  it("an empty range gives zeros, not errors", async () => {
    const r = await report(a.userId, a.facilityId, "2020-01-01T00:00:00Z", "2020-02-01T00:00:00Z");
    expect(r.inspections).toMatchObject({ runs: 0, passed: 0, avg_seconds: 0, by_plan: [] });
    expect(r.tasks).toMatchObject({ total: 0, by_schedule: [] });
  });
  it("carries no names of staff or managers", async () => {
    const text = JSON.stringify(await report(a.userId, a.facilityId));
    for (const s of a.staff) expect(text).not.toContain(s.name);
  });
  it("a viewer can read it; another organisation, a signed-out caller and a bad range cannot", async () => {
    expect((await report(VIEWER, a.facilityId)).inspections).toMatchObject({ runs: 3 });
    await expect(report(b.userId, a.facilityId)).rejects.toThrow(/not authori[sz]ed|permission/i);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.operations_report($1, $2, $3)`, [a.facilityId, FROM, TO]))).rejects.toThrow(/permission denied/i);
    await expect(report(a.userId, a.facilityId, TO, FROM)).rejects.toThrow(/up to 400 days/);
    await expect(report(a.userId, a.facilityId, "2025-01-01T00:00:00Z", "2027-01-01T00:00:00Z")).rejects.toThrow(/up to 400 days/);
  });
  it("the other organisation's report shows only its own run", async () => {
    expect((await report(b.userId, b.facilityId)).inspections).toMatchObject({ runs: 1, passed: 1 });
  });
});
