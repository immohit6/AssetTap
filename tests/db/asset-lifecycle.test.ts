/**
 * Stage 6 part 2 (migration 20270106000200): plan types (inspection, service, calibration), warranty dates, and the quarantine alert.
 * Real migrations on PGlite.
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
const phone = () => a.assets[0]!;
const denied = /not authori[sz]ed|permission/i;
const outbox = async () => (await db.query<Row>(`select recipient_email, payload from public.notification_outbox where kind = 'asset_quarantined' order by recipient_email`)).rows;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  await db.query(`update public.facilities set alerts_enabled = true`);
  for (const [id, email, role] of [[a.userId, "owner-a@example.test", null], [FM, "fm@example.test", "facility_manager"], [VIEWER, "viewer@example.test", "viewer"]] as const) {
    await db.query(`insert into auth.users (id, email) values ($1, $2) on conflict (id) do update set email = excluded.email`, [id, email]);
    if (role) await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [id, a.orgId, role]);
    if (role === "facility_manager") await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [id, a.orgId, a.facilityId]);
  }
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.notification_outbox;
    alter table public.asset_holds disable trigger asset_holds_guard; alter table public.asset_holds disable trigger asset_holds_no_truncate;
    delete from public.asset_holds;
    alter table public.asset_holds enable trigger asset_holds_guard; alter table public.asset_holds enable trigger asset_holds_no_truncate;
    update public.jobs set status = 'cancelled' where status in ('open', 'received'); update public.assets set status = 'available', warranty_expires_on = null;
    update public.facilities set alerts_enabled = true;`);
});

describe("service and calibration plans", () => {
  const plan = () => mgr(a.userId, async (q) => (await q(`select public.create_maintenance_plan($1, 'Annual service', 365, '[]'::jsonb, false, null) as id`, [phone().id]))[0]!.id as string);
  it("a plan is an inspection until a manager gives it a type; the change is audited", async () => {
    const id = await plan();
    expect((await db.query<Row>(`select plan_type from public.maintenance_plans where id = $1`, [id])).rows[0]).toMatchObject({ plan_type: "inspection" });
    await mgr(FM, (q) => q(`select public.set_maintenance_plan_type($1, 'calibration')`, [id]));
    expect((await db.query<Row>(`select plan_type from public.maintenance_plans where id = $1`, [id])).rows[0]).toMatchObject({ plan_type: "calibration" });
    expect((await db.query(`select 1 from public.audit_log where subject_id = $1 and detail like '%type set to calibration'`, [id])).rows).toHaveLength(1);
  });
  it("rejects a bad type and refuses viewers, other organisations and signed-out callers", async () => {
    const id = await plan();
    await expect(mgr(a.userId, (q) => q(`select public.set_maintenance_plan_type($1, 'warranty')`, [id]))).rejects.toThrow(/inspection, service or calibration/);
    await expect(mgr(VIEWER, (q) => q(`select public.set_maintenance_plan_type($1, 'service')`, [id]))).rejects.toThrow(denied);
    await expect(mgr(b.userId, (q) => q(`select public.set_maintenance_plan_type($1, 'service')`, [id]))).rejects.toThrow(denied);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.set_maintenance_plan_type($1, 'service')`, [id]))).rejects.toThrow(/permission denied/i);
    await expect(db.query(`update public.maintenance_plans set plan_type = 'weird' where id = $1`, [id])).rejects.toThrow(/check|violates/i);
  });
});

describe("warranty dates", () => {
  it("a manager sets and clears a warranty date; it is audited", async () => {
    await mgr(FM, (q) => q(`select public.set_asset_warranty($1, '2028-03-01')`, [phone().id]));
    expect((await db.query<Row>(`select warranty_expires_on::text as d from public.assets where id = $1`, [phone().id])).rows[0]).toMatchObject({ d: "2028-03-01" });
    await mgr(FM, (q) => q(`select public.set_asset_warranty($1, null)`, [phone().id]));
    expect((await db.query<Row>(`select warranty_expires_on from public.assets where id = $1`, [phone().id])).rows[0]).toMatchObject({ warranty_expires_on: null });
    expect((await db.query(`select 1 from public.audit_log where subject_id = $1 and detail like 'Warranty%'`, [phone().id])).rows).toHaveLength(2);
  });
  it("rejects silly dates and refuses outsiders", async () => {
    await expect(mgr(a.userId, (q) => q(`select public.set_asset_warranty($1, '1990-01-01')`, [phone().id]))).rejects.toThrow(/between 2000 and 2100/);
    await expect(mgr(VIEWER, (q) => q(`select public.set_asset_warranty($1, '2028-03-01')`, [phone().id]))).rejects.toThrow(denied);
    await expect(mgr(b.userId, (q) => q(`select public.set_asset_warranty($1, '2028-03-01')`, [phone().id]))).rejects.toThrow(denied);
    await expect(db.query(`update public.assets set warranty_expires_on = '1900-01-01' where id = $1`, [phone().id])).rejects.toThrow(/check|violates/i);
  });
  it("managers can read the date, and cannot write it directly", async () => {
    await mgr(a.userId, (q) => q(`select public.set_asset_warranty($1, '2028-03-01')`, [phone().id]));
    expect(await mgr(a.userId, (q) => q(`select warranty_expires_on from public.assets where id = $1`, [phone().id]))).toHaveLength(1);
    await expect(mgr(a.userId, (q) => q(`update public.assets set warranty_expires_on = null`))).rejects.toThrow(/permission denied/i);
    expect(await mgr(b.userId, (q) => q(`select warranty_expires_on from public.assets where id = $1`, [phone().id]))).toHaveLength(0);
  });
});

describe("the quarantine alert", () => {
  const place = (sev: string) => mgr(FM, (q) => q(`select public.place_asset_hold($1, $2, 'Battery swelling', false)`, [phone().id, sev]));
  it("major and safety quarantines e-mail owners and facility managers once, with no names or notes", async () => {
    await place("safety");
    const rows = await outbox();
    expect(rows.map((r) => r.recipient_email)).toEqual(["fm@example.test", "owner-a@example.test"]);
    for (const r of rows) {
      expect(Object.keys(r.payload as Row).sort()).toEqual(["asset_id", "asset_name", "facility_name", "placed_at", "severity", "timezone"]);
      expect(JSON.stringify(r.payload)).not.toContain("Battery swelling");
    }
  });
  it("a minor quarantine sends nothing, and neither does a facility with alerts switched off", async () => {
    await place("minor");
    expect(await outbox()).toHaveLength(0);
    await db.exec(`alter table public.asset_holds disable trigger asset_holds_guard; delete from public.asset_holds; alter table public.asset_holds enable trigger asset_holds_guard; update public.assets set status = 'available'; update public.facilities set alerts_enabled = false`);
    await place("major");
    expect(await outbox()).toHaveLength(0);
  });
  it("never reaches another organisation", async () => {
    await place("major");
    expect((await outbox()).some((r) => String(r.recipient_email).includes("owner-b"))).toBe(false);
  });
});
