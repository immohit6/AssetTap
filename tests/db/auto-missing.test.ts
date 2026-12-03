import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
const U = { fm: "99999999-0000-4000-8000-0000000000e1", viewer: "99999999-0000-4000-8000-0000000000e2" };
beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $3, 'facility_manager'), ($2, $3, 'viewer')`, [U.fm, U.viewer, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $3, $4), ($2, $3, $4)`, [U.fm, U.viewer, a.orgId, a.facilityId]);
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.notification_outbox; update public.custody set returned_at = now() where returned_at is null; update public.assets set status = 'available'`);
  await db.exec(`update public.transfers set status = 'cancelled', resolved_at = now(), resolved_by = 'system' where status = 'pending'`);
  await db.exec(`update public.facilities set auto_missing_days = null, alerts_enabled = false, grace_minutes = 10`);
});

const phone = () => a.assets[0]!;
const alex = () => a.staff[0]!;
const DUE = "2026-12-01T10:00:00Z";
const svc = <T,>(fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const run = async (iso: string) => (await svc((q) => q(`select public.auto_flag_missing($1::timestamptz) as r`, [iso])))[0]!.r as { flagged: number; alerts: number };
const setDays = (days: number | null, as = a.userId) => withRole(db, "authenticated", as, (tx) => tx.query(`select public.set_auto_missing($1, $2)`, [a.facilityId, days]));
const status = async () => (await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone().id])).rows[0]!.status;
async function overdueItem() {
  await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() });
  await db.query(`update public.custody set checked_out_at = $2::timestamptz - interval '8 hours', due_at = $2::timestamptz where asset_id = $1 and returned_at is null`, [phone().id, DUE]);
}

describe("the setting", () => {
  it("is off by default, validated, permissioned and audited", async () => {
    expect((await db.query<{ auto_missing_days: number | null }>(`select auto_missing_days from public.facilities where id = $1`, [a.facilityId])).rows[0]!.auto_missing_days).toBeNull();
    await setDays(7);
    expect((await db.query<{ auto_missing_days: number }>(`select auto_missing_days from public.facilities where id = $1`, [a.facilityId])).rows[0]!.auto_missing_days).toBe(7);
    expect((await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'auto_missing_changed' order by created_at desc, id desc limit 1`)).rows[0]!.detail).toBe("on, 7 days after due");
    await setDays(null);
    expect((await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'auto_missing_changed' order by created_at desc, id desc limit 1`)).rows[0]!.detail).toBe("off");
    await expect(setDays(0)).rejects.toThrow(/between 1 and 90/);
    await expect(setDays(91)).rejects.toThrow(/between 1 and 90/);
    await setDays(3, U.fm);
    await expect(setDays(3, U.viewer)).rejects.toThrow(/Not authorised/);
    await expect(setDays(3, f.b.userId)).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.auto_flag_missing()`))).rejects.toThrow(/permission denied/i);
    await expect(withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.auto_flag_missing()`))).rejects.toThrow(/permission denied/i);
  });
});

describe("flagging", () => {
  it("does nothing while the setting is off, however late the item is", async () => {
    await overdueItem();
    expect(await run("2027-12-01T00:00:00Z")).toEqual({ flagged: 0, alerts: 0 });
    expect(await status()).toBe("checked_out");
  });

  it("waits until due + grace + the chosen days, then marks it missing exactly once and keeps who last held it", async () => {
    await setDays(2);
    await overdueItem();
    expect(await run("2026-12-03T10:09:59Z")).toMatchObject({ flagged: 0 });      // due 10:00 + 10 min grace + 2 days = 03 Dec 10:10
    expect(await status()).toBe("checked_out");
    expect(await run("2026-12-03T10:10:00Z")).toMatchObject({ flagged: 1 });
    expect(await status()).toBe("missing");
    expect(await run("2026-12-09T00:00:00Z")).toMatchObject({ flagged: 0 });
    const ev = await db.query<{ staff_id: string | null; actor_user_id: string | null; note: string }>(`select staff_id, actor_user_id, note from public.asset_events where asset_id = $1 and type = 'missing'`, [phone().id]);
    expect(ev.rows).toEqual([{ staff_id: alex().id, actor_user_id: null, note: "Marked missing automatically: not returned 2 days after it was due" }]);
    expect((await db.query(`select 1 from public.custody where asset_id = $1 and returned_at is null`, [phone().id])).rows).toHaveLength(0);
  });

  it("a flagged item cannot be collected, and recovering it works as usual", async () => {
    await setDays(1);
    await overdueItem();
    await run("2026-12-05T00:00:00Z");
    expect(await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() })).toMatchObject({ ok: false, code: "missing" });
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.recover_asset($1, 'ok', null)`, [phone().id]));
    expect(await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() })).toMatchObject({ ok: true });
  });

  it("an item returned in time, or one that is not out, is never flagged; a waiting hand-over ends", async () => {
    await setDays(1);
    await overdueItem();
    await act(db, { action: "return", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() });
    expect(await run("2027-01-01T00:00:00Z")).toMatchObject({ flagged: 0 });
    expect(await status()).toBe("available");
    await overdueItem();
    await act(db, { action: "offer_transfer", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, key: newKey(), toRef: a.staff[1]!.ref });
    expect(await run("2026-12-05T00:00:00Z")).toMatchObject({ flagged: 1 });
    expect((await db.query<{ status: string }>(`select status from public.transfers where asset_id = $1 order by requested_at desc limit 1`, [phone().id])).rows[0]!.status).toBe("cancelled");
  });

  it("only the facility that chose it is affected", async () => {
    await setDays(1);
    await act(db, { action: "collect", pin: f.b.staff[0]!.pin, facilityId: f.b.facilityId, qr: f.b.assets[0]!.qr, key: newKey() });
    await db.query(`update public.custody set checked_out_at = $2::timestamptz - interval '8 hours', due_at = $2::timestamptz where asset_id = $1 and returned_at is null`, [f.b.assets[0]!.id, DUE]);
    expect(await run("2027-01-01T00:00:00Z")).toMatchObject({ flagged: 0 });
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [f.b.assets[0]!.id])).rows[0]!.status).toBe("checked_out");
  });
});

describe("alerts for a flagged item", () => {
  it("managers are queued one each, once, only when the facility has alerts on", async () => {
    await setDays(1);
    await overdueItem();
    await db.query(`update public.facilities set alerts_enabled = true where id = $1`, [a.facilityId]);
    expect(await run("2026-12-05T00:00:00Z")).toEqual({ flagged: 1, alerts: 2 });
    const rows = await db.query<{ kind: string; recipient_email: string; payload: Record<string, unknown> }>(`select kind, recipient_email, payload from public.notification_outbox order by recipient_email`);
    expect(rows.rows.map((r) => [r.kind, r.recipient_email])).toEqual([["missing_auto", "A@example.test"], ["missing_auto", "fm@example.test"]]);
    expect(rows.rows[0]!.payload).toMatchObject({ asset_id: phone().id, days: 1 });
    expect(JSON.stringify(rows.rows)).not.toMatch(/Test staff|pin/i);
    expect(await run("2026-12-06T00:00:00Z")).toEqual({ flagged: 0, alerts: 0 });
  });
  it("is still flagged, with no mail, when alerts are off", async () => {
    await setDays(1);
    await overdueItem();
    expect(await run("2026-12-05T00:00:00Z")).toEqual({ flagged: 1, alerts: 0 });
  });
});
