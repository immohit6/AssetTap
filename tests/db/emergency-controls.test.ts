/**
 * Final programme Stage 9 (migration 20270110000400): emergency controls. Owner only, fresh authenticator code, reason, audit; returns and
 * history stay available whatever is switched; sessions can be revoked for managers without locking the owner out.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000e1";
const SUPPORT = "dddddddd-0000-4000-8000-0000000000e2";
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const asUser = <T,>(user: string, claims: Record<string, unknown>, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, ...claims })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
const stale = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) - 3600 }] };
const op = <T,>(fn: (q: Q) => Promise<T>, claims: Record<string, unknown> = fresh) => asUser(OP, claims, fn);
const set = (key: string, on: boolean, reason = "Testing the emergency control") => op((q) => q(`select public.platform_system_control_set($1, $2, $3)`, [key, on, reason]));
const has = async (facility: string, feature: string) => (await db.query<{ r: boolean }>(`select public._facility_has_feature($1, $2) as r`, [facility, feature])).rows[0]!.r;
const F = "recurring_tasks";

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const [id, email, role] of [[OP, "op@example.test", "owner"], [SUPPORT, "sup@example.test", "service_admin"]] as const) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, email]);
    await db.query(`insert into public.platform_admins (user_id, role) values ($1, $2)`, [id, role]);
    await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [id]);
  }
  await db.query(`update public.features set state = 'available' where key = $1`, [F]);
});
afterAll(async () => { await db.close(); });

describe("who may use the controls", () => {
  it("a service administrator, a manager and a stale authenticator code are all refused", async () => {
    await expect(asUser(SUPPORT, fresh, (q) => q(`select public.platform_system_control_set('maintenance_mode', true, 'Not allowed for support')`))).rejects.toThrow(/Not authorised/);
    await expect(asUser(f.a.userId, { aal: "aal1" }, (q) => q(`select public.platform_system_control_set('maintenance_mode', true, 'Not allowed for managers')`))).rejects.toThrow(/Not authorised/);
    await expect(op((q) => q(`select public.platform_system_control_set('maintenance_mode', true, 'Stale code attempt')`), stale)).rejects.toThrow(/authenticator code again/);
    expect((await db.query<{ r: boolean }>(`select public._system_control('maintenance_mode') as r`)).rows[0]!.r).toBe(false);
  });
  it("needs a reason and a known control", async () => {
    await expect(set("maintenance_mode", true, "no")).rejects.toThrow(/Give a reason/);
    await expect(set("made_up", true)).rejects.toThrow(/check|Unknown/);
  });
  it("only the server role can read the public status; browsers cannot", async () => {
    await expect(asUser(f.a.userId, { aal: "aal1" }, (q) => q(`select public.system_status()`))).rejects.toThrow(/permission denied/);
    const r = await withRole(db, "service_role", null, async (tx) => (await tx.query(`select public.system_status() as s`)).rows[0] as { s: Record<string, boolean> });
    expect(r.s).toEqual({ maintenance: false, registrations_paused: false, optional_features_off: false });
  });
});

describe("the switches", () => {
  it("maintenance mode is stored, audited and reversible", async () => {
    await set("maintenance_mode", true, "Planned database work");
    const s = await withRole(db, "service_role", null, async (tx) => (await tx.query(`select public.system_status() as s`)).rows[0] as { s: Record<string, boolean> });
    expect(s.s.maintenance).toBe(true);
    const a = (await db.query<{ action: string; previous_value: string; new_value: string }>(`select action, previous_value, new_value from public.platform_audit_log where action = 'emergency_control' order by id desc limit 1`)).rows[0]!;
    expect(a).toMatchObject({ previous_value: "off", new_value: "on" });
    await set("maintenance_mode", false, "Work finished, back to normal");
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.system_control_changes`)).rows[0]!.n).toBe(2);
  });
  it("the change list cannot be edited or deleted", async () => {
    await expect(db.query(`update public.system_control_changes set reason = 'edited reason here'`)).rejects.toThrow();
    await expect(db.query(`delete from public.system_control_changes`)).rejects.toThrow();
  });
  it("pausing registrations stops new organisations but not existing ones", async () => {
    await set("registrations_paused", true, "Investigating abusive sign-ups");
    const NEW = "dddddddd-0000-4000-8000-0000000000e3";
    await db.query(`insert into auth.users (id, email) values ($1, 'new@example.test')`, [NEW]);
    await expect(asUser(NEW, { aal: "aal1" }, (q) => q(`select public.create_organization_with_facility('New Care', 'Wing', 'Australia/Sydney', 12, 'starter', 'monthly')`))).rejects.toThrow(/sign-ups are paused/);
    await set("registrations_paused", false, "Sign-up abuse dealt with");
    const ok = await asUser(NEW, { aal: "aal1" }, (q) => q(`select public.create_organization_with_facility('New Care', 'Wing', 'Australia/Sydney', 12, 'starter', 'monthly') as r`));
    expect(ok[0]!.r).toBeTruthy();
  });
  it("switching optional features off removes them everywhere but never core features", async () => {
    expect(await has(f.a.facilityId, F)).toBe(true);
    await set("optional_features_off", true, "Incident: optional features misbehaving");
    expect(await has(f.a.facilityId, F)).toBe(false);
    expect(await has(f.a.facilityId, "equipment_history")).toBe(true);
    await set("optional_features_off", false, "Incident over, features restored");
    expect(await has(f.a.facilityId, F)).toBe(true);
  });
  it("a staff collect and return still work while every switch is on", async () => {
    const who = f.a.staff[0]!; const asset = f.a.assets[0]!;
    for (const k of ["maintenance_mode", "registrations_paused", "optional_features_off"]) await set(k, true, "Full emergency rehearsal");
    const c = await act(db, { action: "collect", pin: who.pin, facilityId: f.a.facilityId, qr: asset.qr });
    expect(c.ok).toBe(true);
    const r = await act(db, { action: "return", pin: who.pin, facilityId: f.a.facilityId, qr: asset.qr });
    expect(r.ok).toBe(true);
    for (const k of ["maintenance_mode", "registrations_paused", "optional_features_off"]) await set(k, false, "Rehearsal finished, all off");
  });
});

describe("revoking sessions", () => {
  it("signs managers out and keeps platform staff signed in", async () => {
    await db.query(`insert into auth.sessions (user_id) values ($1), ($1), ($2)`, [f.a.userId, OP]);
    await expect(asUser(SUPPORT, fresh, (q) => q(`select public.platform_revoke_manager_sessions('Support is not allowed')`))).rejects.toThrow(/Not authorised/);
    const n = (await op((q) => q(`select public.platform_revoke_manager_sessions('Suspected stolen manager login') as n`)))[0]!.n as number;
    expect(n).toBeGreaterThanOrEqual(2);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from auth.sessions where user_id = $1`, [OP])).rows[0]!.n).toBe(1);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from auth.sessions where user_id = $1`, [f.a.userId])).rows[0]!.n).toBe(0);
  });
});

describe("health snapshot", () => {
  it("is for platform staff only and reports real counts", async () => {
    await expect(asUser(f.a.userId, { aal: "aal1" }, (q) => q(`select public.platform_health()`))).rejects.toThrow(/Not authorised/);
    const h = (await op((q) => q(`select public.platform_health() as h`)))[0]!.h as Record<string, unknown>;
    expect(h.database).toBe(true);
    expect(Object.keys(h.controls as object).sort()).toEqual(["maintenance_mode", "optional_features_off", "registrations_paused"]);
    expect(typeof h.outbox_pending).toBe("number");
  });
});
