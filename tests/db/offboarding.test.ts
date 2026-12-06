import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
const svc = <T,>(fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const owner = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const count = async (table: string, org: string) => Number((await db.query<{ n: string }>(`select count(*) n from public.${table} where org_id = $1`, [org])).rows[0]!.n);
const TABLES = ["facilities", "assets", "staff", "people", "custody", "asset_events", "audit_log", "maintenance_plans", "maintenance_records", "memberships"];

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  const a = f.a, b = f.b;
  for (const o of [a, b]) {
    await act(db, { action: "collect", pin: o.staff[0]!.pin, facilityId: o.facilityId, qr: o.assets[0]!.qr });
    await act(db, { action: "return", pin: o.staff[0]!.pin, facilityId: o.facilityId, qr: o.assets[0]!.qr });
    await act(db, { action: "collect", pin: o.staff[1]!.pin, facilityId: o.facilityId, qr: o.assets[1]!.qr });
    const plan = (await owner(o.userId, (q) => q(`select public.create_maintenance_plan($1, 'Battery', 30, '["ok"]'::jsonb, false, null) as id`, [o.assets[2]!.id])))[0]!.id as string;
    await owner(o.userId, (q) => q(`select public.record_inspection($1, 'pass', '[true]'::jsonb, null)`, [plan]));
    await db.query(`insert into public.pin_attempts (facility_id, source_key, success, created_at) values ($1, 'src:x', false, now() - interval '40 days'), ($1, 'src:y', false, now())`, [o.facilityId]);
  }
});
afterAll(async () => { await db.close(); });

describe("export", () => {
  it("contains the organisation's data and no credentials or secrets", async () => {
    const doc = (await svc((q) => q(`select public.export_organisation($1) as d`, [f.a.orgId])))[0]!.d as Record<string, unknown[]>;
    expect(doc.assets).toHaveLength(3); expect(doc.staff).toHaveLength(3); expect(doc.asset_events!.length).toBeGreaterThan(2);
    expect(doc.maintenance_records).toHaveLength(1);
    const text = JSON.stringify(doc);
    for (const k of ["pin_hash", "setup_hash", "qr_token", "token_hash", "idempotency_key"]) expect(text).not.toContain(`"${k}"`);
    for (const x of f.a.assets) expect(text).not.toContain(x.qr);
    expect(text).not.toContain(f.b.orgId);
  });
  it("is service role only, and the look is logged", async () => {
    await expect(owner(f.a.userId, (q) => q(`select public.export_organisation($1)`, [f.a.orgId]))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.export_organisation($1)`, [f.a.orgId]))).rejects.toThrow();
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.platform_audit_log where action = 'org_exported'`)).rows[0]!.n)).toBe(1);
  });
});

describe("delete", () => {
  it("needs the exact name and refuses while a subscription is live", async () => {
    await expect(svc((q) => q(`select public.delete_organisation($1, 'wrong name')`, [f.b.orgId]))).rejects.toThrow(/does not match/);
    await db.query(`select public.apply_billing_event('evt_live', 't', $1::uuid, 'starter', 'active', null, null, null, null, now())`, [f.b.orgId]);
    await expect(svc((q) => q(`select public.delete_organisation($1, $2)`, [f.b.orgId, "Org B"]))).rejects.toThrow(/Cancel the subscription first/);
    expect(await count("assets", f.b.orgId)).toBe(3);
    await db.query(`select public.apply_billing_event('evt_cancel', 't', $1::uuid, 'starter', 'cancelled', null, null, null, null, now() + interval '1 minute')`, [f.b.orgId]);
  });
  it("is not available to managers, anonymous callers or the app's other roles", async () => {
    await expect(owner(f.b.userId, (q) => q(`select public.delete_organisation($1, 'Org B')`, [f.b.orgId]))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.delete_organisation($1, 'Org B')`, [f.b.orgId]))).rejects.toThrow();
  });
  it("removes one organisation completely, including its history, and touches nothing else", async () => {
    const before = Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await count(t, f.a.orgId)] as const)));
    const res = (await svc((q) => q(`select public.delete_organisation($1, $2) as r`, [f.b.orgId, "Org B"])))[0]!.r as Record<string, number>;
    expect(res.assets).toBe(3); expect(res.asset_events).toBeGreaterThan(2); expect(res.maintenance_records).toBe(1);
    for (const t of TABLES) expect(await count(t, f.b.orgId)).toBe(0);
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.organizations where id = $1`, [f.b.orgId])).rows[0]!.n)).toBe(0);
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.pin_attempts where facility_id = $1`, [f.b.facilityId])).rows[0]!.n)).toBe(0);
    for (const t of TABLES) expect(await count(t, f.a.orgId)).toBe(before[t]);
    const log = await db.query<{ detail: string }>(`select detail from public.platform_audit_log where action = 'org_deleted'`);
    expect(log.rows).toEqual([{ detail: f.b.orgId }]);
  });
  it("leaves the exception closed afterwards: history of other organisations still cannot be deleted", async () => {
    await expect(db.query(`delete from public.asset_events where org_id = $1`, [f.a.orgId])).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.audit_log where org_id = $1`, [f.a.orgId])).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.maintenance_records where org_id = $1`, [f.a.orgId])).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.asset_events`)).rejects.toThrow(/append-only/);
    await expect(db.query(`update public.asset_events set note = 'x' where org_id = $1`, [f.a.orgId])).rejects.toThrow(/append-only/);
  });
  it("a setting naming a different organisation opens nothing", async () => {
    await db.query(`select set_config('assettap.org_delete', $1, false)`, [f.b.orgId]);
    await expect(db.query(`delete from public.asset_events where org_id = $1`, [f.a.orgId])).rejects.toThrow(/append-only/);
    await db.query(`select set_config('assettap.org_delete', '', false)`);
  });
});

describe("purge_old_pin_attempts", () => {
  it("removes rows older than the window, keeps recent ones, refuses a window under 7 days, and is service role only", async () => {
    // Sign-in attempts are also purged opportunistically (2% of attempts), so seed the two rows here, not earlier, to keep the test deterministic.
    await db.query(`delete from public.pin_attempts where facility_id = $1 and source_key in ('src:x', 'src:y')`, [f.a.facilityId]);
    await db.query(`insert into public.pin_attempts (facility_id, source_key, success, created_at) values ($1, 'src:x', false, now() - interval '40 days'), ($1, 'src:y', false, now())`, [f.a.facilityId]);
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.pin_attempts where facility_id = $1 and source_key in ('src:x', 'src:y')`, [f.a.facilityId])).rows[0]!.n)).toBe(2);
    const n = (await svc((q) => q(`select public.purge_old_pin_attempts() as n`)))[0]!.n;
    expect(n).toBe(1);
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.pin_attempts where facility_id = $1 and source_key in ('src:x', 'src:y')`, [f.a.facilityId])).rows[0]!.n)).toBe(1);
    await expect(svc((q) => q(`select public.purge_old_pin_attempts(now(), 3)`))).rejects.toThrow(/at least 7/);
    await expect(owner(f.a.userId, (q) => q(`select public.purge_old_pin_attempts()`))).rejects.toThrow(/permission denied/);
  });
});
