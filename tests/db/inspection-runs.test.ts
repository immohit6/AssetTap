/**
 * Stage 4 part 1 (migration 20270104000100): staff-performed inspections from a template, with QR proof. Real migrations on PGlite.
 * Linking a plan to a template, starting (QR + ID + PIN, same sign-in counters as collecting), finishing (answers checked, server clock, one run per start),
 * the effects on the plan / asset / history, append-only runs, and who can read what.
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
const phone = () => a.assets[0]!;
const alex = () => a.staff[0]!;

const DEF = JSON.stringify({ fields: [
  { key: "powers_on", label: "Powers on", type: "pass_fail", required: true },
  { key: "clean", label: "Clean", type: "yes_no", required: true },
  { key: "remark", label: "Remark", type: "text" },
] });
let template = "";
let tmplVersion = "";

const makePlan = async (title = "Daily check", linked = true, asset = phone().id) => {
  const id = (await mgr(a.userId, (q) => q(`select public.create_maintenance_plan($1, $2, 1, '[]'::jsonb, false, null) as id`, [asset, title])))[0]!.id as string;
  if (linked) await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, template]));
  return id;
};
const start = (plan: string, o: { qr?: string; ref?: string; hash?: string; source?: string } = {}) =>
  svc(async (q) => (await q(`select public.inspection_start($1, $2, $3, $4, $5::uuid) as r`, [o.qr ?? phone().qr, o.ref ?? alex().ref, o.hash ?? alex().hash, o.source ?? "src:test", plan]))[0]!.r as Row);
const finish = (token: string, answers: unknown, outcome: string, note: string | null = null) =>
  svc(async (q) => (await q(`select public.inspection_finish($1, $2::jsonb, $3, $4) as r`, [token, JSON.stringify(answers), outcome, note]))[0]!.r as Row);
const good = { powers_on: "pass", clean: true };

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  await db.query(`insert into auth.users (id, email) values ($1, 'viewer@example.test')`, [VIEWER]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [VIEWER, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [VIEWER, a.orgId, a.facilityId]);
  template = (await mgr(a.userId, (q) => q(`select public.form_template_create($1, 'inspection', 'Safety', 'Phone daily check', 'A quick look', $2::jsonb) as id`, [a.facilityId, DEF])))[0]!.id as string;
  await mgr(a.userId, (q) => q(`select public.form_template_publish($1)`, [template]));
  tmplVersion = (await db.query<{ id: string }>(`select id from public.form_template_versions where template_id = $1 and status = 'published'`, [template])).rows[0]!.id;
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.pin_attempts`);
  await db.exec(`update public.assets set status = 'available'`);
  await db.exec(`alter table public.inspection_flags disable trigger inspection_flags_guard; alter table public.inspection_flags disable trigger inspection_flags_no_truncate;
                 alter table public.inspection_verifications disable trigger inspection_verifications_no_change; alter table public.inspection_verifications disable trigger inspection_verifications_no_truncate;
                 delete from public.inspection_flags; delete from public.inspection_verifications;
                 alter table public.inspection_flags enable trigger inspection_flags_guard; alter table public.inspection_flags enable trigger inspection_flags_no_truncate;
                 alter table public.inspection_verifications enable trigger inspection_verifications_no_change; alter table public.inspection_verifications enable trigger inspection_verifications_no_truncate;
                 alter table public.inspection_runs disable trigger inspection_runs_no_change; alter table public.inspection_runs disable trigger inspection_runs_no_truncate;
                 alter table public.maintenance_records disable trigger maintenance_records_no_update_delete; alter table public.maintenance_records disable trigger maintenance_records_no_truncate;
                 delete from public.inspection_runs; delete from public.inspection_sessions; delete from public.maintenance_records; delete from public.maintenance_plans;
                 alter table public.inspection_runs enable trigger inspection_runs_no_change; alter table public.inspection_runs enable trigger inspection_runs_no_truncate;
                 alter table public.maintenance_records enable trigger maintenance_records_no_update_delete; alter table public.maintenance_records enable trigger maintenance_records_no_truncate`);
});

describe("linking a plan to a template", () => {
  it("a manager links a published inspection template, and it is audited", async () => {
    const id = await makePlan();
    expect((await db.query<{ template_id: string }>(`select template_id from public.maintenance_plans where id = $1`, [id])).rows[0]!.template_id).toBe(template);
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'maintenance_plan_changed' and subject_id = $1`, [id]);
    expect(log.rows.map((r) => r.detail)).toContain("Daily check: template set");
    await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, null)`, [id]));
    expect((await db.query<{ template_id: string | null }>(`select template_id from public.maintenance_plans where id = $1`, [id])).rows[0]!.template_id).toBeNull();
  });
  it("refuses the wrong kind of template, an unpublished one, an archived one, another facility's, a missing plan, and a viewer", async () => {
    const id = await makePlan("Plan", false);
    const checklist = (await mgr(a.userId, (q) => q(`select public.form_template_create($1, 'checklist', 'Safety', 'Just a checklist', 'x', $2::jsonb) as id`, [a.facilityId, DEF])))[0]!.id as string;
    await mgr(a.userId, (q) => q(`select public.form_template_publish($1)`, [checklist]));
    await refuses(() => mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, checklist])), /inspection template/);
    const draft = (await mgr(a.userId, (q) => q(`select public.form_template_create($1, 'inspection', 'Safety', 'Draft only', 'x', $2::jsonb) as id`, [a.facilityId, DEF])))[0]!.id as string;
    await refuses(() => mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, draft])), /no published version/);
    const otherFac = (await mgr(b.userId, (q) => q(`select public.form_template_create($1, 'inspection', 'Safety', 'B only', 'x', $2::jsonb) as id`, [b.facilityId, DEF])))[0]!.id as string;
    await mgr(b.userId, (q) => q(`select public.form_template_publish($1)`, [otherFac]));
    await refuses(() => mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, otherFac])), /inspection template/);
    await refuses(() => mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, ["00000000-0000-4000-8000-000000000999", template])), /not found/);
    await refuses(() => mgr(VIEWER, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, template])), /./);
    await refuses(() => mgr(b.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, template])), /./);
  });
  it("needs the templates feature on the facility's plan", async () => {
    const id = await makePlan("Plan", false);
    await db.query(`update public.facility_entitlements set plan_key = 'professional' where facility_id = $1`, [a.facilityId]);
    await db.query(`update public.org_billing set plan_key = 'professional' where org_id = $1`, [a.orgId]);
    try { await refuses(() => mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, template])), /not part of this facility/); }
    finally {
      await db.query(`update public.facility_entitlements set plan_key = 'pilot' where facility_id = $1`, [a.facilityId]);
      await db.query(`update public.org_billing set plan_key = 'pilot' where org_id = $1`, [a.orgId]);
    }
  });
});

describe("what staff can see before signing in", () => {
  it("lists only active plans linked to a published template, with titles and due dates only", async () => {
    await makePlan("Linked"); await makePlan("Not linked", false);
    const paused = await makePlan("Paused"); await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_active($1, false)`, [paused]));
    const list = (await svc((q) => q(`select public.inspection_plans_for_asset($1) as r`, [phone().qr])))[0]!.r as Row[];
    expect(list.map((p) => p.title)).toEqual(["Linked"]);
    expect(Object.keys(list[0]!).sort()).toEqual(["due_at", "overdue", "plan_id", "title"]);
    expect((await svc((q) => q(`select public.inspection_plans_for_asset('nope') as r`)))[0]!.r).toEqual([]);
  });
});

describe("starting an inspection", () => {
  it("a signed-in staff member at the right label gets the form and a token; only the token's hash is stored", async () => {
    const plan = await makePlan();
    const r = await start(plan);
    expect(r).toMatchObject({ ok: true, plan_title: "Daily check", asset_name: phone().name, staff_name: alex().name });
    expect((r.definition as { fields: unknown[] }).fields).toHaveLength(3);
    const s = (await db.query<{ token_hash: string; staff_id: string; template_version_id: string }>(`select token_hash, staff_id, template_version_id from public.inspection_sessions`)).rows;
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ staff_id: alex().id, template_version_id: tmplVersion });
    expect(s[0]!.token_hash).not.toBe(r.run_token);
  });
  it("a wrong PIN, an unknown label, another organisation's staff, and the wrong plan are all refused, and wrong PINs are counted", async () => {
    const plan = await makePlan();
    expect(await start(plan, { hash: "0".repeat(64) })).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(await start(plan, { qr: "no-such-label-token" })).toMatchObject({ ok: false, code: "label_invalid" });
    expect(await start(plan, { ref: b.staff[0]!.ref, hash: b.staff[0]!.hash })).toMatchObject({ ok: false, code: "invalid_pin" });
    const other = await makePlan("Other asset", true, a.assets[1]!.id);
    expect(await start(other)).toMatchObject({ ok: false, code: "inspection_unavailable" });
    expect(await start("00000000-0000-4000-8000-000000000999")).toMatchObject({ ok: false, code: "inspection_unavailable" });
    const unlinked = await makePlan("Unlinked", false);
    expect(await start(unlinked)).toMatchObject({ ok: false, code: "inspection_unavailable" });
    const failed = (await db.query<{ n: number }>(`select count(*)::int as n from public.pin_attempts where success = false`)).rows[0]!.n;
    expect(failed).toBeGreaterThanOrEqual(2);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.inspection_sessions`)).rows[0]!.n).toBe(0);
  });
  it("repeated wrong PINs lock the sign-in just as they do when collecting", async () => {
    const plan = await makePlan();
    let last: Row = {};
    for (let i = 0; i < 12; i++) last = await start(plan, { hash: "1".repeat(64) });
    expect(last.ok).toBe(false);
    expect(last.code).not.toBe("invalid_pin");   // a lock-out message, not another "wrong PIN"
    expect(await start(plan)).toMatchObject({ ok: false });   // even the right PIN waits
  });
  it("a deactivated staff member cannot start", async () => {
    const plan = await makePlan();
    await db.query(`update public.staff set active = false where id = $1`, [alex().id]);
    try { expect(await start(plan)).toMatchObject({ ok: false, code: "invalid_pin" }); }
    finally { await db.query(`update public.staff set active = true where id = $1`, [alex().id]); }
  });
});

describe("finishing an inspection", () => {
  it("a pass records the run with server times, moves the due date on, and writes history in the usual places", async () => {
    const plan = await makePlan();
    const s = await start(plan);
    const r = await finish(s.run_token as string, { ...good, remark: "All fine" }, "pass", "Looks good");
    expect(r).toMatchObject({ ok: true, outcome: "pass" });
    const run = (await db.query<Row>(`select * from public.inspection_runs`)).rows[0]!;
    expect(run).toMatchObject({ plan_id: plan, asset_id: phone().id, staff_id: alex().id, qr_verified: true, outcome: "pass", note: "Looks good", template_version_id: tmplVersion });
    expect(run.answers).toEqual({ ...good, remark: "All fine" });
    expect(new Date(run.finished_at as string).getTime()).toBeGreaterThanOrEqual(new Date(run.started_at as string).getTime());
    expect(run.duration_seconds as number).toBeGreaterThanOrEqual(0);
    const p = (await db.query<{ last_done_at: Date | null; next_due_at: Date }>(`select last_done_at, next_due_at from public.maintenance_plans where id = $1`, [plan])).rows[0]!;
    expect(p.last_done_at).not.toBeNull();
    expect(p.next_due_at.getTime()).toBeGreaterThan(Date.now());
    const ev = (await db.query<{ type: string; staff_id: string | null }>(`select type, staff_id from public.asset_events where type = 'inspection_passed' and created_at = $1`, [run.finished_at])).rows;
    expect(ev).toEqual([{ type: "inspection_passed", staff_id: alex().id }]);
    expect((await db.query<{ result: string; done_by: string | null }>(`select result, done_by from public.maintenance_records where plan_id = $1`, [plan])).rows).toEqual([{ result: "pass", done_by: null }]);
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone().id])).rows[0]!.status).toBe("available");
  });
  it("a fail makes the plan due now and sends an available item to faulty, with a fault event", async () => {
    const plan = await makePlan();
    const startedAt = (await db.query<{ t: Date }>(`select clock_timestamp() as t`)).rows[0]!.t;
    const s = await start(plan);
    expect(await finish(s.run_token as string, { powers_on: "fail", clean: true }, "fail", "Will not turn on")).toMatchObject({ ok: true, outcome: "fail" });
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone().id])).rows[0]!.status).toBe("faulty");
    const types = (await db.query<{ type: string }>(`select type from public.asset_events where asset_id = $1 and type in ('inspection_failed', 'fault_reported') and created_at >= $2`, [phone().id, startedAt])).rows.map((r) => r.type).sort();
    expect(types).toEqual(["fault_reported", "inspection_failed"]);
    expect((await db.query<{ due: boolean }>(`select next_due_at <= now() as due from public.maintenance_plans where id = $1`, [plan])).rows[0]!.due).toBe(true);
  });
  it("cannot pass with a failed item, missing required answers, unknown fields, wrong types or no outcome", async () => {
    const plan = await makePlan();
    const s = await start(plan); const t = s.run_token as string;
    expect(await finish(t, { powers_on: "fail", clean: true }, "pass")).toMatchObject({ ok: false, code: "answers_invalid" });
    expect(await finish(t, { clean: true }, "pass")).toMatchObject({ ok: false, code: "answers_invalid" });
    expect(await finish(t, { ...good, extra: 1 }, "pass")).toMatchObject({ ok: false, code: "answers_invalid" });
    expect(await finish(t, { powers_on: "pass", clean: "yes" }, "pass")).toMatchObject({ ok: false, code: "answers_invalid" });
    expect(await finish(t, good, "maybe")).toMatchObject({ ok: false, code: "bad_request" });
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.inspection_runs`)).rows[0]!.n).toBe(0);
    expect(await finish(t, good, "pass")).toMatchObject({ ok: true });   // the same token still works once the answers are right
  });
  it("finishing twice records one run only", async () => {
    const plan = await makePlan();
    const before = (await db.query<{ n: number }>(`select count(*)::int as n from public.asset_events where type = 'inspection_passed'`)).rows[0]!.n;
    const s = await start(plan);
    expect(await finish(s.run_token as string, good, "pass")).toMatchObject({ ok: true });
    expect(await finish(s.run_token as string, good, "pass")).toMatchObject({ ok: true, already: true });
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.inspection_runs`)).rows[0]!.n).toBe(1);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.asset_events where type = 'inspection_passed'`)).rows[0]!.n).toBe(before + 1);
  });
  it("an unknown or malformed token, an expired start and a deactivated staff member are refused", async () => {
    const plan = await makePlan();
    expect(await finish("zz", good, "pass")).toMatchObject({ ok: false, code: "bad_request" });
    expect(await finish("a".repeat(64), good, "pass")).toMatchObject({ ok: false, code: "inspection_unknown" });
    const s = await start(plan);
    await db.query(`update public.inspection_sessions set expires_at = now() - interval '1 minute'`);
    expect(await finish(s.run_token as string, good, "pass")).toMatchObject({ ok: false, code: "inspection_expired" });
    const s2 = await start(plan);
    await db.query(`update public.staff set active = false where id = $1`, [alex().id]);
    try { expect(await finish(s2.run_token as string, good, "pass")).toMatchObject({ ok: false, code: "access_not_active" }); }
    finally { await db.query(`update public.staff set active = true where id = $1`, [alex().id]); }
  });
  it("the run keeps the template version it started with, even if a newer one is published meanwhile", async () => {
    const plan = await makePlan();
    const s = await start(plan);
    await mgr(a.userId, (q) => q(`select public.form_template_save_draft($1, 'Phone daily check', 'A quick look', 'Safety', $2::jsonb)`,
      [template, JSON.stringify({ fields: [{ key: "powers_on", label: "Powers on", type: "pass_fail", required: true }, { key: "clean", label: "Clean", type: "yes_no", required: true }, { key: "remark", label: "Remark", type: "text" }, { key: "extra", label: "Extra", type: "text" }] })]));
    await mgr(a.userId, (q) => q(`select public.form_template_publish($1)`, [template]));
    expect(await finish(s.run_token as string, good, "pass")).toMatchObject({ ok: true });
    expect((await db.query<{ template_version_id: string }>(`select template_version_id from public.inspection_runs`)).rows[0]!.template_version_id).toBe(tmplVersion);
    await expect(start(plan)).resolves.toMatchObject({ ok: true });   // a new start uses the new version
    expect((await db.query<{ n: number }>(`select count(distinct template_version_id)::int as n from public.inspection_sessions`)).rows[0]!.n).toBe(2);
  });
});

describe("history and who can read it", () => {
  it("runs can never be changed or deleted", async () => {
    const plan = await makePlan(); const s = await start(plan); await finish(s.run_token as string, good, "pass");
    await refuses(() => db.query(`update public.inspection_runs set outcome = 'fail'`), /append-only/);
    await refuses(() => db.query(`delete from public.inspection_runs`), /append-only/);
    await refuses(() => db.query(`truncate public.inspection_runs`), /append-only|cannot truncate/);
  });
  it("a viewer of the facility sees the runs; another customer sees nothing; sessions are closed to every app role", async () => {
    const plan = await makePlan(); const s = await start(plan); await finish(s.run_token as string, good, "pass", "ok");
    const list = (await mgr(VIEWER, (q) => q(`select public.inspection_runs_list($1) as r`, [a.facilityId])))[0]!.r as Row[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ plan_title: "Daily check", asset_name: phone().name, staff_name: alex().name, outcome: "pass", qr_verified: true });
    expect(JSON.stringify(list)).not.toMatch(/token|pin/i);
    expect((await mgr(VIEWER, (q) => q(`select count(*)::int as n from public.inspection_runs`)))[0]!.n).toBe(1);
    expect((await mgr(b.userId, (q) => q(`select count(*)::int as n from public.inspection_runs`)))[0]!.n).toBe(0);
    await refuses(() => mgr(b.userId, (q) => q(`select public.inspection_runs_list($1)`, [a.facilityId])), /./);
    await refuses(() => mgr(a.userId, (q) => q(`select * from public.inspection_sessions`)), /permission denied/);
    await refuses(() => svc((q) => q(`select * from public.inspection_sessions`)), /permission denied/);
  });
  it("the staff functions are for the server only", async () => {
    const plan = await makePlan();
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_start($1, $2, $3, 'x', $4::uuid)`, [phone().qr, alex().ref, alex().hash, plan])), /permission denied/);
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_finish($1, '{}'::jsonb, 'pass', null)`, ["a".repeat(64)])), /permission denied/);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.inspection_plans_for_asset('x')`)), /permission denied/);
  });
});
