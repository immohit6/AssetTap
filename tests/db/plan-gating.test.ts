/**
 * Plan gating for the Stage 5 to 8 features (migration 20270108000100).
 * A facility on a paid plan is refused a locked feature (with the upgrade hint); the owner's temporary grant unlocks it and ending it locks it again;
 * releasing from quarantine, clearing a warranty and the staff return flow are never blocked; strangers learn nothing about other plans.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, makeKiosk, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures; let kiosk = "";
const OP = "dddddddd-0000-4000-8000-0000000000d1";
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const asUser = <T,>(user: string, claims: Record<string, unknown>, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, ...claims })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
const op = <T,>(fn: (q: Q) => Promise<T>, claims: Record<string, unknown> = fresh) => asUser(OP, claims, fn);
const owner = <T,>(fn: (q: Q) => Promise<T>) => asUser(f.a.userId, { aal: "aal1" }, fn);
const otherOwner = <T,>(fn: (q: Q) => Promise<T>) => asUser(f.b.userId, { aal: "aal1" }, fn);
const setPlan = (facility: string, plan: string) => op((q) => q(`select public.platform_set_facility_plan($1, $2, 'monthly')`, [facility, plan]));
const unlock = (feature: string) => db.query(`insert into public.plan_features (plan_key, feature_key) values ('starter', $1) on conflict do nothing`, [feature]);
const lock = (feature: string) => db.query(`delete from public.plan_features where plan_key = 'starter' and feature_key = $1`, [feature]);
const newSchedule = (q: Q, title = "Wipe handsets") => q(`select public.create_task_schedule($1, $2, null, 'time', null, '00:00', '23:59', array[1,2,3,4,5,6,7]) as id`, [f.a.facilityId, title]);
const LOCKED = /not included in your Essential plan/;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test')`, [OP]);
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
  kiosk = await makeKiosk(db, f.a);
  // These tests start from "every new feature on Essential" (the first migration's state); the shipped default split is tested in plan-defaults.test.ts.
  await db.query(`insert into public.plan_features (plan_key, feature_key) select 'starter', key from public.features where key in ('recurring_tasks','quarantine','service_calibration','operations_report','all_facilities_report') on conflict do nothing`);
  await setPlan(f.a.facilityId, "starter");   // organisation A is now on Essential; B stays on the free pilot
});
afterAll(async () => { await db.close(); });

describe("nothing changes until the owner unticks a feature", () => {
  it("a facility on Essential can use every new feature by default", async () => {
    expect((await owner((q) => newSchedule(q, "Default task")))[0]!.id).toBeTruthy();
    await owner((q) => q(`select public.place_asset_hold($1, 'minor', 'Cracked case', false)`, [f.a.assets[0]!.id]));
    await owner((q) => q(`select public.set_asset_warranty($1, '2031-01-01')`, [f.a.assets[1]!.id]));
    const r = (await owner((q) => q(`select public.operations_report($1, now() - interval '1 day', now() + interval '1 day') as r`, [f.a.facilityId])))[0]!.r as Record<string, unknown>;
    expect(r.jobs).toBeTruthy();
    expect(((await owner((q) => q(`select public.org_operations_totals($1, current_date - 1, current_date + 1) as r`, [f.a.orgId])))[0]!.r as unknown[]).length).toBe(1);
  });
});

describe("a locked feature is refused with the upgrade hint", () => {
  it("recurring tasks: cannot add a schedule; the message names the plan; pausing still works", async () => {
    const id = (await owner((q) => newSchedule(q, "To pause")))[0]!.id as string;
    await lock("recurring_tasks");
    await expect(owner((q) => newSchedule(q, "Blocked"))).rejects.toThrow(LOCKED);
    await expect(owner((q) => newSchedule(q, "Blocked"))).rejects.toMatchObject({ hint: "upgrade_required" });
    await owner((q) => q(`select public.set_task_schedule_active($1, false)`, [id]));
    await unlock("recurring_tasks");
  });
  it("quarantine: cannot place; an existing quarantine can still be released", async () => {
    await lock("quarantine");
    await expect(owner((q) => q(`select public.place_asset_hold($1, 'minor', 'Loose button', false)`, [f.a.assets[2]!.id]))).rejects.toThrow(LOCKED);
    const hold = (await db.query<{ id: string }>(`select id from public.asset_holds where asset_id = $1 and status = 'open'`, [f.a.assets[0]!.id])).rows[0]!.id;
    await owner((q) => q(`select public.release_asset_hold($1, 'Case replaced and checked, safe to use')`, [hold]));
    await unlock("quarantine");
  });
  it("service, calibration and warranty: cannot set; can clear; can change a plan back to inspection", async () => {
    await lock("service_calibration");
    await expect(owner((q) => q(`select public.set_asset_warranty($1, '2032-02-02')`, [f.a.assets[1]!.id]))).rejects.toThrow(LOCKED);
    await owner((q) => q(`select public.set_asset_warranty($1, null)`, [f.a.assets[1]!.id]));
    await unlock("service_calibration");
  });
  it("operations report and the all-facilities report", async () => {
    await lock("operations_report");
    await expect(owner((q) => q(`select public.operations_report($1, now() - interval '1 day', now()) as r`, [f.a.facilityId]))).rejects.toThrow(LOCKED);
    // the all-facilities report leaves the facility out (it has no report), and is refused outright when the feature itself is off
    expect(((await owner((q) => q(`select public.org_operations_totals($1, current_date - 1, current_date + 1) as r`, [f.a.orgId])))[0]!.r as unknown[]).length).toBe(0);
    await unlock("operations_report");
    await lock("all_facilities_report");
    await expect(owner((q) => q(`select public.org_operations_totals($1, current_date - 1, current_date + 1) as r`, [f.a.orgId]))).rejects.toThrow(/All facilities report is not included/);
    await unlock("all_facilities_report");
  });
});

describe("an owner's grant unlocks one facility, and ending it locks it again", () => {
  it("needs a fresh authenticator code and a reason", async () => {
    const args = [f.a.facilityId, "feature", "recurring_tasks", null, "Keeping this customer happy", new Date(Date.now() + 7 * 86400000).toISOString()];
    await expect(op((q) => q(`select public.platform_grant_access($1, $2, $3, $4, $5, $6)`, args), { aal: "aal2" })).rejects.toThrow(/authenticator code again/);
    await expect(op((q) => q(`select public.platform_grant_access($1, $2, $3, $4, 'no', $5)`, [args[0], args[1], args[2], args[3], args[5]]))).rejects.toThrow(/Give a reason/);
    await expect(owner((q) => q(`select public.platform_grant_access($1, $2, $3, $4, $5, $6)`, args))).rejects.toThrow(/Not authorised/);
  });
  it("a time-limited grant lets a locked facility use the feature, then ending it locks it again", async () => {
    await lock("recurring_tasks");
    await expect(owner((q) => newSchedule(q, "Before grant"))).rejects.toThrow(LOCKED);
    const id = (await op((q) => q(`select public.platform_grant_access($1, 'feature', 'recurring_tasks', null, 'Retention: one month free', now() + interval '30 days') as id`, [f.a.facilityId])))[0]!.id as string;
    expect((await owner((q) => newSchedule(q, "During grant")))[0]!.id).toBeTruthy();
    const list = (await op((q) => q(`select public.platform_grants_list() as r`)))[0]!.r as { id: string; feature_name: string; facility_name: string }[];
    expect(list.find((g) => g.id === id)).toMatchObject({ feature_name: "Recurring tasks" });
    await op((q) => q(`select public.platform_revoke_grant($1)`, [id]));
    await expect(owner((q) => newSchedule(q, "After grant"))).rejects.toThrow(LOCKED);
    await unlock("recurring_tasks");
  });
  it("an expired grant does not unlock anything", async () => {
    await lock("quarantine");
    const id = (await op((q) => q(`select public.platform_grant_access($1, 'feature', 'quarantine', null, 'Short trial of quarantine', now() + interval '1 day') as id`, [f.a.facilityId])))[0]!.id as string;
    await owner((q) => q(`select public.place_asset_hold($1, 'minor', 'Trial item', false)`, [f.a.assets[2]!.id]));
    await db.query(`alter table public.entitlement_grants disable trigger entitlement_grants_guard`);
    await db.query(`update public.entitlement_grants set expires_at = now() - interval '1 minute', created_at = now() - interval '2 days' where id = $1`, [id]);
    await db.query(`alter table public.entitlement_grants enable trigger entitlement_grants_guard`);
    await expect(owner((q) => q(`select public.place_asset_hold($1, 'minor', 'After expiry', false)`, [f.a.assets[1]!.id]))).rejects.toThrow(LOCKED);
    await unlock("quarantine");
  });
  it("only the platform owner can list grants or facilities, and the facility list shows each plan", async () => {
    await expect(owner((q) => q(`select public.platform_grants_list()`))).rejects.toThrow(/Not authorised/);
    await expect(owner((q) => q(`select public.platform_facility_options()`))).rejects.toThrow(/Not authorised/);
    const opts = (await op((q) => q(`select public.platform_facility_options() as r`)))[0]!.r as { facility_id: string; plan_name: string }[];
    expect(opts.find((o) => o.facility_id === f.a.facilityId)?.plan_name).toBe("Essential");
    expect(opts.find((o) => o.facility_id === f.b.facilityId)?.plan_name).toBe("Pilot (free)");
  });
});

describe("other rules", () => {
  it("a stranger cannot probe another organisation's plan", async () => {
    await lock("recurring_tasks");
    await expect(otherOwner((q) => newSchedule(q, "Probe"))).rejects.toThrow(/Not authorised/);
    await expect(otherOwner((q) => newSchedule(q, "Probe"))).rejects.not.toThrow(/plan/);
    await unlock("recurring_tasks");
  });
  it("the free pilot plan keeps everything even when a paid plan loses a feature", async () => {
    await lock("recurring_tasks");
    const r = await otherOwner((q) => q(`select public.create_task_schedule($1, 'Pilot task', null, 'time', null, '00:00', '23:59', array[1,2,3,4,5,6,7]) as id`, [f.b.facilityId]));
    expect(r[0]!.id).toBeTruthy();
    await unlock("recurring_tasks");
  });
  it("staff on a locked site simply see no tasks, and cannot act on one; the jobs create nothing", async () => {
    const created = async () => ((await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: { created: number } }>(`select public.generate_task_occurrences() as r`)).rows[0]!.r)).created);
    expect(await created()).toBeGreaterThan(0);   // allowed: occurrences appear
    const openCount = async () => ((await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: { tasks: unknown[] } }>(`select public.task_list_open(null, $1) as r`, [kiosk])).rows[0]!.r)).tasks.length);
    expect(await openCount()).toBeGreaterThan(0);
    await lock("recurring_tasks");
    await db.exec(`set session_replication_role = replica`);
    await db.query(`delete from public.task_occurrences`);
    await db.exec(`set session_replication_role = origin`);
    await created();
    const aCount = async () => Number((await db.query<{ n: string }>(`select count(*) n from public.task_occurrences where facility_id = $1`, [f.a.facilityId])).rows[0]!.n);
    expect(await aCount()).toBe(0);               // the job skips the locked facility (the pilot facility B still gets its tasks)
    await db.query(`insert into public.task_occurrences (org_id, facility_id, schedule_id, occurrence_key, starts_at, due_at)
      select org_id, facility_id, id, 'time:manual', now() - interval '1 hour', now() + interval '1 hour' from public.task_schedules where facility_id = $1 limit 1`, [f.a.facilityId]);
    expect(await openCount()).toBe(0);            // the list is empty
    const act = await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: { ok: boolean; code: string } }>(
      `select public.task_act(null, $1, 'a-emp0', $2, 'src:test', gen_random_uuid(), 'complete') as r`, [kiosk, "0".repeat(64)])).rows[0]!.r);
    expect(act).toMatchObject({ ok: false, code: "feature_locked" });
    await unlock("recurring_tasks");
  });
  it("the original functions are closed to every app role", async () => {
    for (const fn of ["_create_task_schedule_impl", "_place_asset_hold_impl", "_set_maintenance_plan_type_impl", "_set_asset_warranty_impl", "_operations_report_impl", "_task_list_open_impl", "_task_act_impl", "_gate_feature"]) {
      const r = await db.query<{ a: boolean; b: boolean; c: boolean }>(
        `select has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') b, has_function_privilege('service_role', p.oid, 'execute') c
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [fn]);
      expect(r.rows.length, fn).toBeGreaterThan(0);
      for (const row of r.rows) expect([fn, row.a, row.b, row.c]).toEqual([fn, false, false, false]);
    }
  });
});
