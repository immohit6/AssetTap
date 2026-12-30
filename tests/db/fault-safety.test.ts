/** Final programme 1.4 (migration 20270109000300): a fault reported as a possible safety concern alerts managers at once and cannot be switched off; staff cannot release the item. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite; let f: Fixtures; let a: Org;
const FM = "eeeeeeee-0000-4000-8000-0000000000f3";
const alex = () => a.staff[0]!;
const phone = () => a.assets[0]!;
// The event ledger is append-only, so earlier tests' faults stay; only the newest fault report is looked at.
const outbox = async () => (await db.query<{ recipient_email: string; payload: { severity?: string } }>(`select recipient_email, payload from public.notification_outbox where kind = 'fault'
  and dedupe_key = 'fault:' || (select id::text from public.asset_events where type = 'fault_reported' order by created_at desc, id desc limit 1) order by recipient_email`)).rows;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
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
  await db.exec(`delete from public.notification_outbox; delete from public.notification_prefs; delete from public.pin_attempts;
    update public.custody set returned_at = now() where returned_at is null; update public.assets set status = 'available'; update public.facilities set alerts_enabled = true`);
});
const report = (note: string) => act(db, { action: "report_fault", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, note });

describe("possible safety concern", () => {
  it("alerts every manager at once, even one who switched fault alerts off, and the item cannot be collected", async () => {
    await withRole(db, "authenticated", FM, (tx) => tx.query(`select public.set_notification_pref('fault', false)`));
    expect((await report("Possible safety concern. Battery swelling")).ok).toBe(true);
    const rows = await outbox();
    expect(rows.map((r) => r.recipient_email)).toEqual(["fm@example.test", "owner-a@example.test"]);
    expect(rows.every((r) => r.payload.severity === "safety")).toBe(true);
    expect((await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr })).ok).toBe(false);
  });
  it("a minor or major problem is an ordinary fault alert that a manager can switch off", async () => {
    await withRole(db, "authenticated", FM, (tx) => tx.query(`select public.set_notification_pref('fault', false)`));
    await report("Minor problem. Scratched case");
    expect(await outbox()).toEqual([]); // nothing is queued until the regular sweep runs
    await db.query(`select public.sweep_alerts()`);
    expect((await outbox()).map((r) => r.recipient_email)).toEqual(["owner-a@example.test"]);
  });
  it("is not queued twice when the regular sweep runs, and still goes out when the facility's alerts switch is off (mandatory, test report fault 2)", async () => {
    await report("Possible safety concern. Hot to touch");
    await db.query(`select public.sweep_alerts()`);
    expect(await outbox()).toHaveLength(2);
    await db.exec(`delete from public.notification_outbox; update public.assets set status = 'available'; update public.facilities set alerts_enabled = false`);
    await report("Possible safety concern. Hot again");
    await db.query(`select public.sweep_alerts()`);
    expect(await outbox()).toHaveLength(2);
  });
  it("a minor or major fault still respects the alerts switch", async () => {
    await db.exec(`delete from public.notification_outbox; update public.assets set status = 'available'; update public.facilities set alerts_enabled = false`);
    await report("Major. Screen cracked");
    await db.query(`select public.sweep_alerts()`);
    expect(await outbox()).toEqual([]);
  });
});
