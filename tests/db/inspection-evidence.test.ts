/**
 * Stage 4 part 2 (migration 20270104000200): photo evidence. Records only (the files live in a private bucket the database never sees):
 * limits, the staff-side begin/confirm/discard path, "photo required", who may see or keep a photo, 12-month retention and the purge lists,
 * and that a photo record can only move forward. Real migrations on PGlite.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite; let f: Fixtures; let a: Org; let b: Org;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const VIEWER = "eeeeeeee-0000-4000-8000-0000000000e2";
const mgr = <T,>(user: string, fn: (q: Q) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const svc = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
const phone = () => a.assets[0]!;
const alex = () => a.staff[0]!;
const DEF = JSON.stringify({ fields: [{ key: "powers_on", label: "Powers on", type: "pass_fail", required: true }] });
const good = { powers_on: "pass" };
let template = "";
const sha = (n: number) => n.toString(16).padStart(64, "0");

const makePlan = async (required = false) => {
  const id = (await mgr(a.userId, (q) => q(`select public.create_maintenance_plan($1, 'Daily check', 1, '[]'::jsonb, false, null) as id`, [phone().id])))[0]!.id as string;
  await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_template($1, $2)`, [id, template]));
  if (required) await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_evidence_required($1, true)`, [id]));
  return id;
};
const start = async (plan: string) =>
  (await svc(async (q) => (await q(`select public.inspection_start($1, $2, $3, 'src:test', $4::uuid) as r`, [phone().qr, alex().ref, alex().hash, plan]))[0]!.r as Row)).run_token as string;
const begin = (token: string, n = 1, dhash: string | null = "0123456789abcdef", bytes = 1000) =>
  svc(async (q) => (await q(`select public.inspection_evidence_begin($1, $2, $3, $4) as r`, [token, sha(n), dhash, bytes]))[0]!.r as Row);
const confirm = (id: string) => svc(async (q) => (await q(`select public.inspection_evidence_confirm($1) as r`, [id]))[0]!.r as boolean);
const photo = async (token: string, n = 1) => { const r = await begin(token, n); expect(r.ok).toBe(true); await confirm(r.id as string); return r; };
const finish = (token: string, outcome = "pass") =>
  svc(async (q) => (await q(`select public.inspection_finish($1, $2::jsonb, $3, null) as r`, [token, JSON.stringify(good), outcome]))[0]!.r as Row);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  await db.query(`insert into auth.users (id, email) values ($1, 'viewer2@example.test')`, [VIEWER]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [VIEWER, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [VIEWER, a.orgId, a.facilityId]);
  template = (await mgr(a.userId, (q) => q(`select public.form_template_create($1, 'inspection', 'Safety', 'Evidence check', 'x', $2::jsonb) as id`, [a.facilityId, DEF])))[0]!.id as string;
  await mgr(a.userId, (q) => q(`select public.form_template_publish($1)`, [template]));
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.pin_attempts; update public.assets set status = 'available'`);
  await db.exec(`alter table public.inspection_flags disable trigger inspection_flags_guard; alter table public.inspection_flags disable trigger inspection_flags_no_truncate;
                 alter table public.inspection_verifications disable trigger inspection_verifications_no_change; alter table public.inspection_verifications disable trigger inspection_verifications_no_truncate;
                 delete from public.inspection_flags; delete from public.inspection_verifications;
                 alter table public.inspection_flags enable trigger inspection_flags_guard; alter table public.inspection_flags enable trigger inspection_flags_no_truncate;
                 alter table public.inspection_verifications enable trigger inspection_verifications_no_change; alter table public.inspection_verifications enable trigger inspection_verifications_no_truncate;
                 alter table public.inspection_evidence disable trigger inspection_evidence_guard; alter table public.inspection_evidence disable trigger inspection_evidence_no_truncate;
                 alter table public.inspection_runs disable trigger inspection_runs_no_change; alter table public.inspection_runs disable trigger inspection_runs_no_truncate;
                 alter table public.maintenance_records disable trigger maintenance_records_no_update_delete; alter table public.maintenance_records disable trigger maintenance_records_no_truncate;
                 delete from public.inspection_evidence; delete from public.inspection_runs; delete from public.inspection_sessions; delete from public.maintenance_records; delete from public.maintenance_plans;
                 alter table public.inspection_evidence enable trigger inspection_evidence_guard; alter table public.inspection_evidence enable trigger inspection_evidence_no_truncate;
                 alter table public.inspection_runs enable trigger inspection_runs_no_change; alter table public.inspection_runs enable trigger inspection_runs_no_truncate;
                 alter table public.maintenance_records enable trigger maintenance_records_no_update_delete; alter table public.maintenance_records enable trigger maintenance_records_no_truncate`);
});

describe("adding a photo during an inspection", () => {
  it("records the photo for the open inspection with a private path and a 12-month retention date", async () => {
    const token = await start(await makePlan());
    const r = await begin(token);
    expect(r.ok).toBe(true);
    const row = (await db.query<Row>(`select * from public.inspection_evidence`)).rows[0]!;
    expect(row).toMatchObject({ confirmed_at: null, keep: false, purged_at: null, bytes: 1000, dhash: "0123456789abcdef" });
    expect(row.storage_path).toBe(r.path);
    expect(String(r.path)).toMatch(new RegExp(`^${a.orgId}/${a.facilityId}/[0-9a-f-]{36}/${r.id}\\.jpg$`));
    const months = (await db.query<{ m: number }>(`select round(extract(epoch from (retention_until - created_at)) / 86400.0 / 30.4)::int as m from public.inspection_evidence`)).rows[0]!.m;
    expect(months).toBe(12);
    expect(await confirm(r.id as string)).toBe(true);
    expect(await confirm(r.id as string)).toBe(false);   // confirming twice changes nothing
  });
  it("refuses a bad token, bad hashes, a bad size, a repeat photo, a sixth photo, and a finished or expired inspection", async () => {
    const plan = await makePlan();
    const token = await start(plan);
    expect(await begin("zz")).toMatchObject({ ok: false, code: "bad_request" });
    expect(await begin("a".repeat(64))).toMatchObject({ ok: false, code: "inspection_unknown" });
    expect(await svc(async (q) => (await q(`select public.inspection_evidence_begin($1, 'nothex', null, 10) as r`, [token]))[0]!.r)).toMatchObject({ ok: false, code: "bad_request" });
    expect(await begin(token, 1, "nothex!!")).toMatchObject({ ok: false, code: "bad_request" });
    expect(await begin(token, 1, null, 0)).toMatchObject({ ok: false, code: "bad_request" });
    expect(await begin(token, 1, null, 3145729)).toMatchObject({ ok: false, code: "bad_request" });
    expect((await begin(token, 1, null)).ok).toBe(true);
    expect(await begin(token, 1)).toMatchObject({ ok: false, code: "photo_duplicate" });
    for (let i = 2; i <= 5; i++) expect((await begin(token, i)).ok).toBe(true);
    expect(await begin(token, 6)).toMatchObject({ ok: false, code: "photo_limit" });
    await db.query(`update public.inspection_sessions set expires_at = now() - interval '1 minute'`);
    expect(await begin(token, 7)).toMatchObject({ ok: false });
    await db.query(`update public.inspection_sessions set expires_at = now() + interval '1 hour'`);
    const t2 = await start(plan);
    await photo(t2); await finish(t2);
    expect(await begin(t2, 9)).toMatchObject({ ok: false, code: "inspection_unknown" });
  });
  it("a failed upload can be forgotten, but a confirmed photo cannot", async () => {
    const token = await start(await makePlan());
    const r = await begin(token);
    await svc((q) => q(`select public.inspection_evidence_discard($1)`, [r.id]));
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.inspection_evidence`)).rows[0]!.n).toBe(0);
    const r2 = await photo(token, 2);
    await svc((q) => q(`select public.inspection_evidence_discard($1)`, [r2.id]));
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.inspection_evidence`)).rows[0]!.n).toBe(1);
  });
});

describe("photo required", () => {
  it("a plan that needs a photo cannot be finished without a confirmed one", async () => {
    const plan = await makePlan(true);
    const token = await start(plan);
    expect(await finish(token)).toMatchObject({ ok: false, code: "evidence_required" });
    await begin(token);   // started but never confirmed does not count
    expect(await finish(token)).toMatchObject({ ok: false, code: "evidence_required" });
    await photo(token, 2);
    expect(await finish(token)).toMatchObject({ ok: true, outcome: "pass" });
  });
  it("a plan that does not need one finishes without; photos are attached to the run when there are some", async () => {
    const t1 = await start(await makePlan());
    expect(await finish(t1)).toMatchObject({ ok: true });
    const t2 = await start((await db.query<{ id: string }>(`select id from public.maintenance_plans limit 1`)).rows[0]!.id);
    const p = await photo(t2);
    const r = await finish(t2);
    expect((await db.query<{ run_id: string }>(`select run_id from public.inspection_evidence where id = $1`, [p.id])).rows[0]!.run_id).toBe(r.run_id);
  });
  it("only a manager of the facility can change the setting", async () => {
    const plan = await makePlan();
    await refuses(() => mgr(VIEWER, (q) => q(`select public.set_maintenance_plan_evidence_required($1, true)`, [plan])), /./);
    await refuses(() => mgr(b.userId, (q) => q(`select public.set_maintenance_plan_evidence_required($1, true)`, [plan])), /./);
    await mgr(a.userId, (q) => q(`select public.set_maintenance_plan_evidence_required($1, true)`, [plan]));
    expect((await db.query<{ evidence_required: boolean }>(`select evidence_required from public.maintenance_plans where id = $1`, [plan])).rows[0]!.evidence_required).toBe(true);
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'maintenance_plan_changed' and subject_id = $1`, [plan]);
    expect(log.rows.map((x) => x.detail)).toContain("Daily check: photo required");
  });
});

describe("seeing and keeping photos", () => {
  const runWithPhoto = async () => {
    const token = await start(await makePlan());
    const p = await photo(token); await begin(token, 2);   // one confirmed, one never confirmed
    const r = await finish(token);
    return { run: r.run_id as string, photo: p.id as string, path: p.path as string };
  };
  it("a viewer of the facility gets the confirmed photos only; another customer is refused", async () => {
    const x = await runWithPhoto();
    const list = (await mgr(VIEWER, (q) => q(`select public.inspection_run_evidence($1) as r`, [x.run])))[0]!.r as Row[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: x.photo, path: x.path, keep: false });
    await refuses(() => mgr(b.userId, (q) => q(`select public.inspection_run_evidence($1)`, [x.run])), /./);
    await refuses(() => mgr(a.userId, (q) => q(`select * from public.inspection_evidence`)), /permission denied/);
    await refuses(() => svc((q) => q(`select * from public.inspection_evidence`)), /permission denied/);
    const runs = (await mgr(VIEWER, (q) => q(`select public.inspection_runs_list($1) as r`, [a.facilityId])))[0]!.r as Row[];
    expect(runs[0]!.photos).toBe(1);
  });
  it("the path of one photo is given only to someone who may view the facility; start says whether a photo is required", async () => {
    const x = await runWithPhoto();
    expect((await mgr(VIEWER, (q) => q(`select public.inspection_evidence_get($1) as r`, [x.photo])))[0]!.r).toBe(x.path);
    await refuses(() => mgr(b.userId, (q) => q(`select public.inspection_evidence_get($1)`, [x.photo])), /./);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.inspection_evidence_get($1)`, [x.photo])), /permission denied/);
    await refuses(() => mgr(VIEWER, (q) => q(`select public.inspection_evidence_get('00000000-0000-4000-8000-000000000999')`)), /no longer available/);
    const plan = await makePlan(true);
    const r = await svc(async (q) => (await q(`select public.inspection_start($1, $2, $3, 'src:test', $4::uuid) as r`, [phone().qr, alex().ref, alex().hash, plan]))[0]!.r as Row);
    expect(r.evidence_required).toBe(true);
  });
  it("a manager can keep a photo past 12 months (audited); a viewer cannot", async () => {
    const x = await runWithPhoto();
    await refuses(() => mgr(VIEWER, (q) => q(`select public.inspection_evidence_keep($1, true)`, [x.photo])), /./);
    await refuses(() => mgr(b.userId, (q) => q(`select public.inspection_evidence_keep($1, true)`, [x.photo])), /./);
    await mgr(a.userId, (q) => q(`select public.inspection_evidence_keep($1, true)`, [x.photo]));
    const row = (await db.query<{ keep: boolean; kept_by: string }>(`select keep, kept_by from public.inspection_evidence where id = $1`, [x.photo])).rows[0]!;
    expect(row).toEqual({ keep: true, kept_by: a.userId });
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'maintenance_plan_changed' and detail like '%photo kept%'`);
    expect(log.rows.length).toBeGreaterThan(0);
  });
});

describe("retention and clean-up", () => {
  it("lists photos past their date and old unfinished uploads; never a kept or a current one; marking purged is one way", async () => {
    const token = await start(await makePlan());
    const old = await photo(token, 1); const fresh = await photo(token, 2); const kept = await photo(token, 3); const stale = await begin(token, 4);
    await db.query(`alter table public.inspection_evidence disable trigger inspection_evidence_guard`);
    await db.query(`update public.inspection_evidence set retention_until = now() - interval '1 day' where id = any ($1::uuid[])`, [[old.id, kept.id]]);
    await db.query(`update public.inspection_evidence set created_at = now() - interval '2 days' where id = $1`, [stale.id]);
    await db.query(`alter table public.inspection_evidence enable trigger inspection_evidence_guard`);
    await mgr(a.userId, (q) => q(`select public.inspection_evidence_keep($1, true)`, [kept.id]));
    const due = (await svc((q) => q(`select public.evidence_purge_due(now()) as r`)))[0]!.r as { id: string; path: string }[];
    const ids = due.map((d) => d.id).sort();
    expect(ids).toEqual([old.id, stale.id].sort());
    expect(ids).not.toContain(fresh.id as string);
    expect(due.find((d) => d.id === old.id)!.path).toBe(old.path);
    expect((await svc((q) => q(`select public.evidence_mark_purged($1::uuid[]) as n`, [ids])))[0]!.n).toBe(2);
    expect((await svc((q) => q(`select public.evidence_mark_purged($1::uuid[]) as n`, [ids])))[0]!.n).toBe(0);
    expect(((await svc((q) => q(`select public.evidence_purge_due(now()) as r`)))[0]!.r as unknown[]).length).toBe(0);
  });
  it("purge functions are for the server only", async () => {
    await refuses(() => mgr(a.userId, (q) => q(`select public.evidence_purge_due(now())`)), /permission denied/);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.evidence_mark_purged('{}')`)), /permission denied/);
    await refuses(() => mgr(a.userId, (q) => q(`select public.inspection_evidence_begin('a', 'b', null, 1)`)), /permission denied/);
  });
});

describe("a photo record only moves forward", () => {
  it("its path, hash, size and dates never change; a confirmed record is never deleted or truncated; a purge date is never undone", async () => {
    const token = await start(await makePlan());
    const p = await photo(token);
    await refuses(() => db.query(`update public.inspection_evidence set sha256 = $1`, [sha(99)]), /append-only/);
    await refuses(() => db.query(`update public.inspection_evidence set retention_until = retention_until + interval '1 year'`), /append-only/);
    await refuses(() => db.query(`update public.inspection_evidence set confirmed_at = null`), /append-only/);
    await refuses(() => db.query(`delete from public.inspection_evidence`), /append-only/);
    await refuses(() => db.query(`truncate public.inspection_evidence`), /append-only/);
    await svc((q) => q(`select public.evidence_mark_purged($1::uuid[])`, [[p.id]]));
    await refuses(() => db.query(`update public.inspection_evidence set purged_at = null`), /append-only/);
  });
});
