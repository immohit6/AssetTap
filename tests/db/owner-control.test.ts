/**
 * Final programme Stage 2 (migration 20270110000100): owner audit history with previous/new values, organisation feature overrides,
 * the fixed order of evaluation of _facility_has_feature (kill switch beats pilot, deny beats plan, core is untouchable), support notes,
 * dashboard and pilot overview. Every operator action needs the owner role and a fresh authenticator code.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000d1";
const SUPPORT = "dddddddd-0000-4000-8000-0000000000d2";
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const asUser = <T,>(user: string, claims: Record<string, unknown>, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, ...claims })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
const stale = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) - 3600 }] };
const op = <T,>(fn: (q: Q) => Promise<T>, claims: Record<string, unknown> = fresh) => asUser(OP, claims, fn);
const support = <T,>(fn: (q: Q) => Promise<T>) => asUser(SUPPORT, fresh, fn);
const manager = <T,>(fn: (q: Q) => Promise<T>) => asUser(f.a.userId, { aal: "aal1" }, fn);
const has = async (facility: string, feature: string) => (await db.query<{ r: boolean }>(`select public._facility_has_feature($1, $2) as r`, [facility, feature])).rows[0]!.r;
const setPlan = (facility: string, plan: string) => op((q) => q(`select public.platform_set_facility_plan($1, $2, 'monthly')`, [facility, plan]));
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

describe("order of evaluation", () => {
  it("pilot plan has every switched-on feature; the kill switch beats the pilot plan", async () => {
    expect(await has(f.a.facilityId, F)).toBe(true);
    await op((q) => q(`select public.platform_feature_set_state($1, 'disabled', 'Safety check of the kill switch')`, [F]));
    expect(await has(f.a.facilityId, F)).toBe(false);
    await op((q) => q(`select public.platform_feature_set_state($1, 'available', 'Back on after the check')`, [F]));
    expect(await has(f.a.facilityId, F)).toBe(true);
  });
  it("core features can never be switched off or overridden", async () => {
    await expect(op((q) => q(`select public.platform_org_override_set($1, 'equipment_history', 'deny', null, 'Trying to remove history')`, [f.a.orgId]))).rejects.toThrow(/cannot be switched off/);
    expect(await has(f.a.facilityId, "equipment_history")).toBe(true);
  });
  it("on a paid plan: not on the plan = no; allow override = yes; deny override beats the plan; ending restores", async () => {
    await setPlan(f.a.facilityId, "starter");
    await db.query(`delete from public.plan_features where plan_key = 'starter' and feature_key = $1`, [F]);
    expect(await has(f.a.facilityId, F)).toBe(false);
    const id = (await op((q) => q(`select public.platform_org_override_set($1, $2, 'allow', 30, 'Promised during sales call') as id`, [f.a.orgId, F])))[0]!.id as string;
    expect(await has(f.a.facilityId, F)).toBe(true);
    await op((q) => q(`select public.platform_org_override_end($1, 'Sales promise over')`, [id]));
    expect(await has(f.a.facilityId, F)).toBe(false);
    await db.query(`insert into public.plan_features (plan_key, feature_key) values ('starter', $1) on conflict do nothing`, [F]);
    expect(await has(f.a.facilityId, F)).toBe(true);
    await op((q) => q(`select public.platform_org_override_set($1, $2, 'deny', null, 'Restricted while we investigate')`, [f.a.orgId, F]));
    expect(await has(f.a.facilityId, F)).toBe(false);
    expect(await has(f.b.facilityId, F)).toBe(true); // another organisation is untouched
  });
  it("an override that has expired no longer applies; a billing block beats an allow override", async () => {
    await db.query(`delete from public.plan_features where plan_key = 'starter' and feature_key = $1`, [F]);
    await db.query(`update public.org_feature_overrides set revoked_at = now() where org_id = $1 and revoked_at is null`, [f.a.orgId]);
    await db.query(`insert into public.org_feature_overrides (org_id, feature_key, mode, reason, created_by, created_at, expires_at) values ($1, $2, 'allow', 'old promise', $3, now() - interval '3 days', now() - interval '1 day')`, [f.a.orgId, F, OP]);
    expect(await has(f.a.facilityId, F)).toBe(false);
    await op((q) => q(`select public.platform_org_override_set($1, $2, 'allow', 10, 'Current promise')`, [f.a.orgId, F]));
    expect(await has(f.a.facilityId, F)).toBe(true);
    await op((q) => q(`select public.platform_set_suspension($1, true, 'Unpaid invoice test')`, [f.a.orgId]));
    expect(await has(f.a.facilityId, F)).toBe(false);
    await op((q) => q(`select public.platform_set_suspension($1, false, 'Paid up')`, [f.a.orgId]));
    expect(await has(f.a.facilityId, F)).toBe(true);
  });
  it("an allow override cannot be given for a feature that is not switched on", async () => {
    await db.query(`update public.features set state = 'internal_testing' where key = $1`, [F]);
    await expect(op((q) => q(`select public.platform_org_override_set($1, $2, 'allow', 5, 'Should be refused')`, [f.a.orgId, F]))).rejects.toThrow(/not switched on/);
    await db.query(`update public.features set state = 'available' where key = $1`, [F]);
  });
});

describe("who may do what", () => {
  it("managers, strangers and support staff cannot set or end overrides, read the audit search or the dashboard", async () => {
    await expect(manager((q) => q(`select public.platform_org_override_set($1, $2, 'deny', null, 'Not allowed')`, [f.a.orgId, F]))).rejects.toThrow(/Not authorised/);
    await expect(support((q) => q(`select public.platform_org_override_set($1, $2, 'deny', null, 'Not allowed')`, [f.a.orgId, F]))).rejects.toThrow(/Not authorised/);
    await expect(support((q) => q(`select public.platform_audit_search(null, null, null, null)`))).rejects.toThrow(/Not authorised/);
    await expect(manager((q) => q(`select public.platform_dashboard()`))).rejects.toThrow(/Not authorised/);
    await expect(manager((q) => q(`select public.platform_pilot_overview()`))).rejects.toThrow(/Not authorised/);
    await expect(manager((q) => q(`select public.platform_org_detail($1)`, [f.a.orgId]))).rejects.toThrow(/Not authorised/);
  });
  it("changes need a fresh authenticator code and a real reason", async () => {
    await expect(op((q) => q(`select public.platform_org_override_set($1, $2, 'deny', null, 'Needs fresh code')`, [f.a.orgId, F]), stale)).rejects.toMatchObject({ hint: "reauth_required" });
    await expect(op((q) => q(`select public.platform_org_override_set($1, $2, 'deny', null, 'no')`, [f.a.orgId, F]))).rejects.toThrow(/reason/);
  });
  it("overrides cannot be edited or deleted, only ended", async () => {
    await expect(db.query(`update public.org_feature_overrides set mode = 'deny'`)).rejects.toThrow();
    await expect(db.query(`delete from public.org_feature_overrides`)).rejects.toThrow();
    await expect(manager((q) => q(`select * from public.org_feature_overrides`))).rejects.toThrow();
  });
});

describe("audit history", () => {
  it("records the previous and new value of plan, state and suspension changes, and can be searched", async () => {
    await setPlan(f.b.facilityId, "starter");
    const r = (await op((q) => q(`select public.platform_audit_search('facility plan', 'value_changed', null, null, 20) as r`)))[0]!.r as Record<string, unknown>[];
    const hit = r.find((x) => x.new_value === "starter");
    expect(hit).toMatchObject({ previous_value: "pilot", new_value: "starter", org_name: expect.any(String) });
    const s = (await op((q) => q(`select public.platform_audit_search('Paid up', null, null, null, 20) as r`)))[0]!.r as Record<string, unknown>[];
    expect(s[0]).toMatchObject({ previous_value: "suspended", new_value: "not suspended" });
    const none = (await op((q) => q(`select public.platform_audit_search('zzz-no-such-thing', null, null, null, 20) as r`)))[0]!.r as unknown[];
    expect(none).toEqual([]);
  });
  it("is still append-only", async () => {
    await expect(db.query(`update public.platform_audit_log set detail = 'x'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.platform_audit_log`)).rejects.toThrow(/append-only/);
  });
  it("lists the action names for the filter", async () => {
    const a = (await op((q) => q(`select public.platform_audit_actions() as r`)))[0]!.r as string[];
    expect(a).toContain("value_changed");
  });
});

describe("support notes, dashboard, pilots", () => {
  it("support staff and the owner can add notes; they are kept in order; nobody can edit them", async () => {
    await support((q) => q(`select public.platform_support_note_add($1, 'Called about the label printer; resolved.')`, [f.a.orgId]));
    await op((q) => q(`select public.platform_support_note_add($1, 'Follow up in two weeks.')`, [f.a.orgId]));
    const d = (await support((q) => q(`select public.platform_org_detail($1) as d`, [f.a.orgId])))[0]!.d as { notes: { note: string; author: string }[] };
    expect(d.notes.map((n) => n.note)).toEqual(["Follow up in two weeks.", "Called about the label printer; resolved."]);
    await expect(db.query(`update public.org_support_notes set note = 'x'`)).rejects.toThrow(/append-only/);
    await expect(op((q) => q(`select public.platform_support_note_add($1, 'x')`, [f.a.orgId]))).rejects.toThrow(/3 to 1000/);
  });
  it("the org detail does not expose staff names, employee IDs or equipment names", async () => {
    const d = JSON.stringify((await op((q) => q(`select public.platform_org_detail($1) as d`, [f.a.orgId])))[0]!.d);
    expect(d).not.toMatch(/employee/i);
    for (const a of f.a.assets) expect(d).not.toContain(a.name ?? "\u0000");
  });
  it("dashboard and pilot overview return counts only", async () => {
    const d = (await op((q) => q(`select public.platform_dashboard() as d`)))[0]!.d as Record<string, unknown>;
    expect(d.organisations).toBeGreaterThanOrEqual(2);
    expect(d).toHaveProperty("by_plan"); expect(d).toHaveProperty("quiet_14_days"); expect(d).toHaveProperty("features_by_state");
    const p = (await op((q) => q(`select public.platform_pilot_overview() as d`)))[0]!.d as Record<string, unknown>[];
    expect(Array.isArray(p)).toBe(true);
    for (const row of p) expect(Object.keys(row).sort()).toEqual(["assets", "created_at", "days_in_pilot", "events_14_days", "facilities", "grants", "last_activity", "name", "org_id", "staff", "suspended"]);
  });
});
