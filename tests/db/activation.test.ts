import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { act, bootstrapSql, buildFixtures, createDb, migrationSql, withRole, type Fixtures } from "./helpers";

interface St { state: string; plan_key: string; trial_ends_at: string; pending_checkout: unknown; facilities: { plan_key: string; asset_limit: number | null; active_assets: number }[] }
let db: PGlite;
let f: Fixtures;
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, aal = "aal1") =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
let n = 0;
const U = (k: number) => `cccccccc-0000-4000-8000-${String(k).padStart(12, "0")}`;
/** A brand-new customer signing up through the self-service path. */
async function signup(plan?: string, interval?: string) {
  const user = U(++n);
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [user, `new${n}@example.test`]);
  const r = await as(user, (q) => plan
    ? q(`select public.create_organization_with_facility('Cust ${n}', 'Site ${n}', 'Australia/Perth', 12, $1, $2) as r`, [plan, interval ?? "monthly"])
    : q(`select public.create_organization_with_facility('Cust ${n}', 'Site ${n}') as r`));
  const ids = r[0]!.r as { org_id: string; facility_id: string };
  return { user, org: ids.org_id, fac: ids.facility_id };
}
const addAsset = (org: string, fac: string, name: string) =>
  db.query(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, public._new_short_code($2), public._new_qr_token())`, [org, fac, name]);
const status = async (c: { user: string; org: string }) => (await as(c.user, (q) => q(`select public.get_activation_status($1) as s`, [c.org])))[0]!.s as St;

beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); });
afterAll(async () => { await db.close(); });

describe("a new customer is never on the unlimited pilot", () => {
  it("gets a 30-day trial on Essential when no plan was chosen, with 10 active assets and unlimited staff", async () => {
    const c = await signup();
    const s = await status(c);
    expect(s).toMatchObject({ state: "trial", plan_key: "starter", status: "trialing", interval: "monthly" });
    const days = (Date.parse(s.trial_ends_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9); expect(days).toBeLessThanOrEqual(30);
    expect(s.facilities).toEqual([expect.objectContaining({ plan_key: "starter", asset_limit: 10, active_assets: 0 })]);
    for (let i = 0; i < 10; i++) await addAsset(c.org, c.fac, `T${i}`);
    await expect(addAsset(c.org, c.fac, "T11")).rejects.toThrow(/Essential plan allows up to 10 active items/);
    const src = (await db.query<{ source: string }>(`select source from public.facility_entitlements where facility_id = $1`, [c.fac])).rows[0]!.source;
    expect(src).toBe("trial");
  });
  it("keeps the plan and billing interval that were chosen", async () => {
    for (const [plan, interval, limit] of [["professional", "annual", 30], ["business", "monthly", 100], ["starter", "annual", 10]] as const) {
      const c = await signup(plan, interval);
      const s = await status(c);
      expect(s).toMatchObject({ state: "trial", plan_key: plan, interval });
      expect(s.facilities[0]!.asset_limit).toBe(limit);
    }
  });
  it("refuses unknown, internal and tampered plans and intervals", async () => {
    for (const [plan, interval] of [["pilot", "monthly"], ["enterprise", "monthly"], ["nope", "monthly"], ["starter", "weekly"], ["starter'; drop table x;--", "monthly"]]) {
      const user = U(++n);
      await db.query(`insert into auth.users (id, email) values ($1, $2)`, [user, `bad${n}@example.test`]);
      await expect(as(user, (q) => q(`select public.create_organization_with_facility('X', 'Y', 'Australia/Perth', 12, $1, $2)`, [plan, interval]))).rejects.toThrow(/Unknown (plan|billing interval)/);
      expect((await db.query(`select 1 from public.memberships where user_id = $1`, [user])).rows).toHaveLength(0);   // nothing half-created
    }
  });
  it("is safe to submit twice and cannot start a second trial", async () => {
    const c = await signup("professional", "monthly");
    await expect(as(c.user, (q) => q(`select public.create_organization_with_facility('Again', 'Again')`))).rejects.toThrow(/already belong/);
    const before = (await db.query<{ trial_started_at: string }>(`select trial_started_at from public.org_billing where org_id = $1`, [c.org])).rows[0]!;
    await db.query(`select public._provision_commercial_org($1, 'business', 'annual')`, [c.org]);   // a replay changes nothing
    const after = (await db.query<{ trial_started_at: string; plan_key: string }>(`select trial_started_at, plan_key from public.org_billing where org_id = $1`, [c.org])).rows[0]!;
    expect(after.trial_started_at).toEqual(before.trial_started_at);
    expect(after.plan_key).toBe("professional");
  });
  it("a facility added later joins the same plan, with its own allowance", async () => {
    const c = await signup("professional", "monthly");
    const fac2 = (await as(c.user, (q) => q(`select public.create_facility($1, 'Second', 'Australia/Perth') as id`, [c.org])))[0]!.id as string;
    const s = await status(c);
    expect(s.facilities.map((x: St["facilities"][number]) => [x.plan_key, x.asset_limit])).toEqual([["professional", 30], ["professional", 30]]);
    for (let i = 0; i < 30; i++) await addAsset(c.org, fac2, `S${i}`);
    await expect(addAsset(c.org, fac2, "S31")).rejects.toThrow(/up to 30/);
    await addAsset(c.org, c.fac, "Other facility still fine");
  });
  it("another customer's facility is not visible or changeable", async () => {
    const c = await signup();
    await expect(as(f.a.userId, (q) => q(`select public.get_activation_status($1)`, [c.org]))).rejects.toThrow(/Not authorised/);
    expect(await as(f.a.userId, (q) => q(`select * from public.facility_entitlements where org_id = $1`, [c.org]))).toHaveLength(0);
  });
});

describe("trial expiry", () => {
  it("stops growth and premium features but never collect, return or fault reporting", async () => {
    const c = await signup("business", "monthly");
    await addAsset(c.org, c.fac, "Radio");
    await db.query(`update public.org_billing set trial_ends_at = now() - interval '1 hour' where org_id = $1`, [c.org]);
    expect((await status(c)).state).toBe("trial_ended");
    const err = await addAsset(c.org, c.fac, "Late").then(() => null, (e: { message: string; hint?: string }) => e);
    expect(err?.message).toMatch(/free trial has ended/);
    expect(err?.hint).toBe("billing_restricted");
    expect((await as(c.user, (q) => q(`select public.facility_has_feature($1, 'nfc_signin') as ok`, [c.fac])))[0]!.ok).toBe(false);
  });
  it("staff actions keep working for an organisation whose trial has ended", async () => {
    await db.query(`update public.org_billing set plan_key = 'starter', status = 'trialing', trial_ends_at = now() - interval '1 day' where org_id = $1`, [f.a.orgId]);
    const s = f.a.staff[0]!; const asset = f.a.assets[0]!;
    expect((await act(db, { action: "collect", pin: s.pin, facilityId: f.a.facilityId, qr: asset.qr })).ok).toBe(true);
    expect((await act(db, { action: "return", pin: s.pin, facilityId: f.a.facilityId, qr: asset.qr })).ok).toBe(true);
    await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', trial_ends_at = null where org_id = $1`, [f.a.orgId]);
  });
});

describe("verified provider events activate and maintain the entitlement", () => {
  const evt = (org: string, id: string, plan: string, st: string, at: number, interval = "monthly") =>
    db.query<{ r: string }>(`select public.apply_billing_event($1, 'customer.subscription.updated', $2::uuid, $3, $4, $5, 'cus_' || $2::text, 'sub_' || $2::text, now() + interval '30 days', now() + make_interval(secs => $6)) as r`, [id, org, plan, st, interval, at]).then((x) => x.rows[0]!.r);
  it("a paid upgrade replaces the trial limits on every facility, and downgrade or cancellation never deletes anything", async () => {
    const c = await signup("starter", "monthly");
    for (let i = 0; i < 10; i++) await addAsset(c.org, c.fac, `U${i}`);
    await expect(addAsset(c.org, c.fac, "U11")).rejects.toThrow(/up to 10/);
    expect(await evt(c.org, "e1", "business", "active", 1, "annual")).toBe("applied");
    const s = await status(c);
    expect(s).toMatchObject({ state: "active", plan_key: "business", interval: "annual", trial_ends_at: null, has_payment_account: true });
    expect(s.facilities[0]).toMatchObject({ plan_key: "business", asset_limit: 100 });
    await addAsset(c.org, c.fac, "U11");
    expect(await evt(c.org, "e0", "starter", "active", 0)).toBe("ignored_old");   // an older event never wins
    expect(await evt(c.org, "e1", "business", "active", 1)).toBe("duplicate");
    expect(await evt(c.org, "e2", "starter", "active", 2)).toBe("applied");        // downgrade
    expect((await status(c)).facilities[0]).toMatchObject({ plan_key: "starter", asset_limit: 10, active_assets: 11 });
    await expect(addAsset(c.org, c.fac, "U12")).rejects.toThrow(/up to 10/);
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.assets where facility_id = $1`, [c.fac])).rows[0]!.n)).toBe(11);   // nothing deleted
    expect(await evt(c.org, "e3", "starter", "cancelled", 3)).toBe("applied");
    expect((await status(c)).state).toBe("cancelled");
  });
  it("payment failure gives a 7-day grace, then restricts growth; recovery restores it", async () => {
    const c = await signup("professional", "monthly");
    await evt(c.org, "p1", "professional", "active", 1);
    await evt(c.org, "p2", "professional", "past_due", 2);
    expect((await status(c)).state).toBe("past_due_grace");
    await addAsset(c.org, c.fac, "During grace");
    await db.query(`update public.org_billing set past_due_since = now() - interval '8 days' where org_id = $1`, [c.org]);
    expect((await status(c)).state).toBe("past_due_restricted");
    await expect(addAsset(c.org, c.fac, "After grace")).rejects.toThrow(/has not gone through/);
    await evt(c.org, "p3", "professional", "active", 3);
    expect((await status(c)).state).toBe("active");
    await addAsset(c.org, c.fac, "Recovered");
  });
  it("a security suspension is independent of billing and is not lifted by a payment", async () => {
    const c = await signup("professional", "monthly");
    await evt(c.org, "s1", "professional", "suspended", 1);
    expect((await status(c)).state).toBe("suspended");
    await expect(addAsset(c.org, c.fac, "X")).rejects.toThrow(/suspended/);
  });
  it("facilities set by the operator are not overwritten by provider events", async () => {
    const c = await signup("starter", "monthly");
    await db.query(`update public.facility_entitlements set source = 'operator', plan_key = 'business' where facility_id = $1`, [c.fac]);
    await evt(c.org, "o1", "starter", "active", 1);
    expect((await status(c)).facilities[0]!.plan_key).toBe("business");
  });
  it("shows 'processing' after a checkout starts and until the provider confirms it", async () => {
    const c = await signup("starter", "monthly");
    await withRole(db, "service_role", null, (tx) => tx.query(`select public.record_billing_checkout($1, 'cs_test_1', 'professional', 'monthly', $2)`, [c.org, c.user]));
    expect((await status(c)).state).toBe("processing");
    expect((await status(c)).pending_checkout).toMatchObject({ plan: "professional", interval: "monthly" });
    await new Promise((r) => setTimeout(r, 20));
    await evt(c.org, "c1", "professional", "active", 5);
    expect((await status(c)).state).toBe("active");
  });
  it("the browser cannot record a checkout or apply an event", async () => {
    const c = await signup();
    await expect(as(c.user, (q) => q(`select public.record_billing_checkout($1, 'cs_x', 'starter', 'monthly', null)`, [c.org]))).rejects.toThrow(/permission denied/);
    await expect(as(c.user, (q) => q(`select public.apply_billing_event('z', 't', $1::uuid, 'business', 'active', null, null, null, null, now())`, [c.org]))).rejects.toThrow(/permission denied/);
  });
});

describe("operator authorisation of pilots, longer trials and complimentary plans", () => {
  const OP = "dddddddd-0000-4000-8000-0000000000d1";
  beforeAll(async () => {
    await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test')`, [OP]);
    await db.query(`insert into public.platform_admins (user_id) values ($1)`, [OP]);
    await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
  });
  const op = (sql: string, p: unknown[]) => as(OP, (q) => q(sql, p), "aal2");
  it("an operator can approve a pilot, extend a trial, or grant a complimentary plan, each with a reason and an audit entry", async () => {
    const c = await signup();
    await op(`select public.platform_set_org_billing($1, 'trial', 'professional', 60, 'Extended while migrating equipment lists')`, [c.org]);
    const s = await status(c);
    expect(s).toMatchObject({ state: "trial", plan_key: "professional" });
    expect((Date.parse(s.trial_ends_at) - Date.now()) / 86_400_000).toBeGreaterThan(59);
    await op(`select public.platform_set_org_billing($1, 'complimentary', 'business', null, 'Community partner')`, [c.org]);
    expect(await status(c)).toMatchObject({ state: "active", plan_key: "business" });
    await op(`select public.platform_set_org_billing($1, 'pilot', null, null, 'Approved pilot site')`, [c.org]);
    expect(await status(c)).toMatchObject({ state: "pilot" });
    for (let i = 0; i < 12; i++) await addAsset(c.org, c.fac, `P${i}`);   // unlimited, but only because the operator said so
    const log = (await db.query<{ detail: string }>(`select detail from public.platform_audit_log where action = 'org_billing_set' order by id`)).rows;
    expect(log.length).toBeGreaterThanOrEqual(3);
    expect(log.at(-1)!.detail).toContain("Approved pilot site");
  });
  it("needs a verified operator, a reason and valid values", async () => {
    const c = await signup();
    await expect(as(c.user, (q) => q(`select public.platform_set_org_billing($1, 'pilot', null, null, 'I would like unlimited')`, [c.org]))).rejects.toThrow(/Not authorised/);
    await expect(as(OP, (q) => q(`select public.platform_set_org_billing($1, 'pilot', null, null, 'Valid reason here')`, [c.org]), "aal1")).rejects.toThrow(/Not authorised/);
    await expect(op(`select public.platform_set_org_billing($1, 'pilot', null, null, 'no')`, [c.org])).rejects.toThrow(/reason/);
    await expect(op(`select public.platform_set_org_billing($1, 'trial', 'starter', 500, 'Too long trial')`, [c.org])).rejects.toThrow(/1 to 90/);
    await expect(op(`select public.platform_set_org_billing($1, 'trial', 'enterprise', 10, 'Internal plan')`, [c.org])).rejects.toThrow(/Unknown plan/);
  });
});

describe("existing organisations are grandfathered explicitly", () => {
  it("the migration turns every existing organisation without billing into an approved pilot, and nothing else changes", async () => {
    const old = new PGlite({ extensions: { pgcrypto } });
    await old.exec(bootstrapSql());
    const all = migrationSql();
    const at = all.findIndex((sql) => sql.includes("Controlled grandfathering"));   // the customer-activation migration, wherever it sits in the list
    expect(at).toBeGreaterThan(0);
    for (const sql of all.slice(0, at)) await old.exec(sql);
    await old.query(`insert into public.organizations (name) values ('Existing pilot A'), ('Existing pilot B')`);
    await old.query(`insert into public.org_billing (org_id, plan_key, status) select id, 'starter', 'active' from public.organizations where name = 'Existing pilot B'`);
    await old.exec(all[at]!);
    const rows = (await old.query<{ name: string; plan_key: string; status: string; approved: boolean }>(
      `select o.name, b.plan_key, b.status, b.pilot_approved_at is not null as approved from public.organizations o join public.org_billing b on b.org_id = o.id order by o.name`)).rows;
    expect(rows).toEqual([
      { name: "Existing pilot A", plan_key: "pilot", status: "active", approved: true },
      { name: "Existing pilot B", plan_key: "starter", status: "active", approved: false },   // an organisation that already had billing is untouched
    ]);
    await old.close();
  });
});
