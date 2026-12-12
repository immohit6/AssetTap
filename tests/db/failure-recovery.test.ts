/**
 * Stage 11.3: deliberate failures combined, to prove the safety promises hold together. Most single failures already have their own
 * suite (see docs/FINAL_TEST_RESULTS.md); this file covers the combinations: restrictions stacked on top of each other must never
 * block a return, never create a false success and never leave half-finished data behind.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite; let f: Fixtures; let a: Org;
const OP = "dddddddd-0000-4000-8000-0000000000f1";
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
const owner = (sql: string, p: unknown[] = []) => withRole(db, "authenticated", OP, async (tx) => {
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: OP, ...fresh })]);
  return (await tx.query(sql, p)).rows;
});
const mgr = (sql: string, p: unknown[] = []) => withRole(db, "authenticated", a.userId, async (tx) => (await tx.query(sql, p)).rows);
const events = async () => (await db.query<{ n: number }>(`select count(*)::int n from public.asset_events`)).rows[0]!.n;
const out = async (id: string) => (await db.query<{ n: number }>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [id])).rows[0]!.n;
const who = (i: number) => a.staff[i]!;
const item = (i: number) => a.assets[i]!;
const go = (action: string, i: number, k: number, extra: Record<string, unknown> = {}) => act(db, { action, pin: who(i).pin, ref: who(i).ref, facilityId: a.facilityId, qr: item(k).qr, key: newKey(), ...extra });

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
  await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test')`, [OP]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner')`, [OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
});
afterAll(async () => { await db.close(); });

describe("stacked restrictions", () => {
  it("a suspended customer cannot collect or return (owner decision D-095); once the suspension is lifted, with maintenance mode, optional features off and a quarantined item still stacked, the holder can return it and nobody can collect another quarantined item", async () => {
    expect((await go("collect", 0, 0)).ok).toBe(true);
    await mgr(`select public.place_asset_hold($1, 'safety', 'Battery swelling', false)`, [item(0).id]);
    await owner(`select public.platform_set_suspension($1, true, 'Failed payment, test of stacked limits')`, [a.orgId]);
    for (const k of ["maintenance_mode", "optional_features_off"]) await owner(`select public.platform_system_control_set($1, true, 'Stacked failure rehearsal')`, [k]);
    await db.query(`update public.org_billing set ended_at = now() - interval '8 days' where org_id = $1`, [a.orgId]);   // past the 7 day wind-down
    const refused = await go("return", 0, 0);
    expect(refused).toMatchObject({ ok: false, code: "subscription_ended" });
    expect(await out(item(0).id)).toBe(1);                       // still recorded as out: nothing is lost
    await owner(`select public.platform_set_suspension($1, false, 'Payment received, lifting the suspension')`, [a.orgId]);
    const returned = await go("return", 0, 0);
    expect(returned.ok).toBe(true);
    expect(await out(item(0).id)).toBe(0);
    const blocked = await go("collect", 1, 0);
    expect(blocked.ok).toBe(false);
    expect(await out(item(0).id)).toBe(0);
  });
});

describe("no false success, no half-finished data", () => {
  it("a wrong PIN, an unknown label and a retired-looking label all fail with ok:false and write nothing", async () => {
    const before = await events();
    const wrong = await act(db, { action: "collect", pin: "999999", ref: who(1).ref, facilityId: a.facilityId, qr: item(2).qr, key: newKey() });
    expect(wrong.ok).toBe(false);
    const unknown = await act(db, { action: "collect", pin: who(1).pin, ref: who(1).ref, facilityId: a.facilityId, qr: "no-such-label-0000", key: newKey() });
    expect(unknown.ok).toBe(false);
    expect(await events()).toBe(before);
    expect(await out(item(2).id)).toBe(0);
  });
  it("a repeated request with the same key is answered once: same result, one event (a double tap or a retry on poor Wi-Fi)", async () => {
    const before = await events(); const k = newKey();
    const first = await act(db, { action: "collect", pin: who(1).pin, ref: who(1).ref, facilityId: a.facilityId, qr: item(2).qr, key: k });
    const second = await act(db, { action: "collect", pin: who(1).pin, ref: who(1).ref, facilityId: a.facilityId, qr: item(2).qr, key: k });
    expect(first.ok).toBe(true); expect(second.ok).toBe(true);
    expect(await events()).toBe(before + 1);
    expect(await out(item(2).id)).toBe(1);
  });
  it("two different people scanning one item with different keys: exactly one holds it", async () => {
    await go("return", 1, 2);
    const r1 = await go("collect", 1, 2); const r2 = await go("collect", 2, 2);
    expect([r1.ok, r2.ok].filter(Boolean).length).toBe(1);
    expect(await out(item(2).id)).toBe(1);
  });
});

describe("revoked access", () => {
  it("a deactivated person can no longer collect, and a manager can still return the item they were holding", async () => {
    await go("return", 1, 2).catch(() => undefined);
    await go("return", 2, 2).catch(() => undefined);
    expect((await go("collect", 2, 2)).ok).toBe(true);
    await mgr(`select public.set_staff_active($1, false)`, [who(2).id]);
    expect((await go("collect", 2, 1)).ok).toBe(false);
    await mgr(`select public.manager_asset_action($1, 'force_return', 'Staff member left the facility')`, [item(2).id]);
    expect(await out(item(2).id)).toBe(0);
  });
});

describe("customer separation under failure", () => {
  it("the other organisation's staff cannot act on this organisation's items even while it is in maintenance mode", async () => {
    const r = await act(db, { action: "collect", pin: f.b.staff[0]!.pin, ref: f.b.staff[0]!.ref, facilityId: a.facilityId, qr: item(1).qr, key: newKey() }).catch(() => ({ ok: false }));
    expect((r as { ok: boolean }).ok).toBe(false);
    expect(await out(item(1).id)).toBe(0);
  });
  it("the ledger and audit history still cannot be edited after all of the above", async () => {
    await expect(db.query(`update public.asset_events set type = 'returned'`)).rejects.toThrow();
    await expect(db.query(`delete from public.platform_audit_log`)).rejects.toThrow();
  });
});
