/**
 * Final programme 1.1 and 1.3 (migration 20270109000100): personal alert preferences for every kind, mandatory safety quarantines,
 * automatic "missing" alerts on their own switch, and warranty-expiry reminders (30 days, once per item and date, never changes the item).
 * Real migrations on PGlite.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite; let f: Fixtures; let a: Org; let b: Org;
type Row = Record<string, unknown>;
const FM = "eeeeeeee-0000-4000-8000-0000000000f2";
const mgr = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const phone = () => a.assets[0]!;
const outbox = async (kind: string) => (await db.query<Row>(`select recipient_email from public.notification_outbox where kind = $1 order by recipient_email`, [kind])).rows.map((r) => r.recipient_email);
const KINDS = ["overdue", "fault", "maintenance", "handover", "task", "missing", "quarantine", "warranty"];

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  await db.query(`update public.facilities set alerts_enabled = true`);
  await db.query(`insert into auth.users (id, email) values ($1, 'owner-a@example.test') on conflict (id) do update set email = excluded.email`, [a.userId]);
  await db.query(`insert into auth.users (id, email) values ($1, 'fm@example.test')`, [FM]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'facility_manager')`, [FM, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [FM, a.orgId, a.facilityId]);
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.notification_outbox; delete from public.notification_prefs;
    alter table public.asset_holds disable trigger asset_holds_guard; alter table public.asset_holds disable trigger asset_holds_no_truncate;
    delete from public.asset_holds;
    alter table public.asset_holds enable trigger asset_holds_guard; alter table public.asset_holds enable trigger asset_holds_no_truncate;
    update public.jobs set status = 'cancelled' where status in ('open', 'received'); update public.assets set status = 'available', warranty_expires_on = null;`);
});

describe("personal preferences", () => {
  it("every kind can be switched off and on again, and an unknown kind is refused", async () => {
    for (const k of KINDS) {
      await mgr(FM, (q) => q(`select public.set_notification_pref($1, false)`, [k]));
      expect((await db.query<Row>(`select enabled from public.notification_prefs where user_id = $1 and kind = $2`, [FM, k])).rows[0]).toMatchObject({ enabled: false });
      await mgr(FM, (q) => q(`select public.set_notification_pref($1, true)`, [k]));
    }
    await expect(mgr(FM, (q) => q(`select public.set_notification_pref('everything', false)`))).rejects.toThrow(/Unknown kind/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.set_notification_pref('task', false)`))).rejects.toThrow(/permission denied/i);
  });
  it("a preference changes only the person's own row and never lets anyone receive more", async () => {
    await mgr(FM, (q) => q(`select public.set_notification_pref('warranty', false)`));
    const rows = (await db.query<Row>(`select user_id from public.notification_prefs`)).rows;
    expect(rows).toEqual([{ user_id: FM }]);
    // a person outside the organisation is never a recipient, whatever their preferences say
    const out = (await db.query<Row>(`select rcpt_email from public._alert_recipients($1, $2, 'warranty', false, true)`, [a.orgId, a.facilityId])).rows.map((r) => r.rcpt_email);
    expect(out).toContain("fm@example.test"); // mandatory ignores the preference
    expect(out).not.toContain("owner-b@example.test");
    const none = (await db.query<Row>(`select rcpt_email from public._alert_recipients($1, $2, 'warranty', false)`, [b.orgId, a.facilityId])).rows;
    expect(none.find((r) => r.rcpt_email === "fm@example.test")).toBeUndefined();
  });
});

describe("quarantine alerts and preferences", () => {
  it("a major quarantine respects the quarantine switch, a safety quarantine does not", async () => {
    await mgr(FM, (q) => q(`select public.set_notification_pref('quarantine', false)`));
    await mgr(a.userId, (q) => q(`select public.place_asset_hold($1, 'major', 'Cracked screen', false)`, [phone().id]));
    expect(await outbox("asset_quarantined")).toEqual(["owner-a@example.test"]);
    await db.exec(`delete from public.notification_outbox`);
    await db.exec(`alter table public.asset_holds disable trigger asset_holds_guard; alter table public.asset_holds disable trigger asset_holds_no_truncate; delete from public.asset_holds; alter table public.asset_holds enable trigger asset_holds_guard; alter table public.asset_holds enable trigger asset_holds_no_truncate; update public.assets set status = 'available'`);
    await mgr(a.userId, (q) => q(`select public.place_asset_hold($1, 'safety', 'Battery swelling', false)`, [phone().id]));
    expect(await outbox("asset_quarantined")).toEqual(["fm@example.test", "owner-a@example.test"]);
  });
});

describe("warranty reminders", () => {
  const setWarranty = (date: string) => db.query(`update public.assets set warranty_expires_on = $2 where id = $1`, [phone().id, date]);
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const sweep = async () => (await db.query<{ r: { queued: number } }>(`select public.warranty_sweep() r`)).rows[0]!.r.queued;
  it("queues one reminder per person for a warranty ending within 30 days, and not twice", async () => {
    await setWarranty(day(20));
    expect(await sweep()).toBe(2);
    expect(await sweep()).toBe(0);
    expect(await outbox("warranty_expiry")).toEqual(["fm@example.test", "owner-a@example.test"]);
  });
  it("ignores warranties further away, already past, retired items, unset dates, and alerts-off facilities", async () => {
    await setWarranty(day(45)); expect(await sweep()).toBe(0);
    await setWarranty(day(-3)); expect(await sweep()).toBe(0);
    await setWarranty(day(10)); await db.query(`update public.assets set status = 'retired' where id = $1`, [phone().id]); expect(await sweep()).toBe(0);
    await db.query(`update public.assets set status = 'available' where id = $1`, [phone().id]);
    await db.query(`update public.facilities set alerts_enabled = false where id = $1`, [a.facilityId]); expect(await sweep()).toBe(0);
    await db.query(`update public.facilities set alerts_enabled = true`);
  });
  it("honours the warranty preference, never changes the item, and a changed date is a new reminder", async () => {
    await mgr(FM, (q) => q(`select public.set_notification_pref('warranty', false)`));
    await setWarranty(day(5));
    expect(await sweep()).toBe(1);
    expect(await outbox("warranty_expiry")).toEqual(["owner-a@example.test"]);
    expect((await db.query<Row>(`select status from public.assets where id = $1`, [phone().id])).rows[0]).toMatchObject({ status: "available" });
    await setWarranty(day(6)); expect(await sweep()).toBe(1);
  });
  it("the sweep is not callable by signed-in users or visitors", async () => {
    await expect(mgr(a.userId, (q) => q(`select public.warranty_sweep()`))).rejects.toThrow(/permission denied/i);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.warranty_sweep()`))).rejects.toThrow(/permission denied/i);
  });
});

describe("automatic missing alerts follow their own preference", () => {
  // The sweep itself is covered in missing.test.ts; here we check which preference it reads.
  it("the sweep reads the 'missing' switch, not the overdue one", async () => {
    const src = (await db.query<{ s: string }>(`select pg_get_functiondef('public.auto_flag_missing(timestamptz)'::regprocedure) s`)).rows[0]!.s;
    expect(src).toContain(`'missing', false`);
    expect(src).not.toContain(`'overdue', false`);
  });
});
