/**
 * Upgrade prompts (migration 20270113000100): what a facility could unlock on a bigger plan, and asking the owner to upgrade.
 * Nothing here changes what a plan includes or who may do what; it only describes the plan table and records requests.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000e1";
const FM = "dddddddd-0000-4000-8000-0000000000e2";     // facility manager granted facility A
const FM_NONE = "dddddddd-0000-4000-8000-0000000000e3"; // facility manager with no grants
const VIEWER = "dddddddd-0000-4000-8000-0000000000e4";  // viewer granted facility A
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const as = async <T,>(user: string, fn: (q: Q) => Promise<T>, aal = "aal1"): Promise<T> => {
  const email = (await db.query<{ email: string }>(`select email from auth.users where id = $1`, [user])).rows[0]?.email;   // a real sign-in token carries the e-mail
  return withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, email, aal, amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
};
const owner = <T,>(fn: (q: Q) => Promise<T>) => as(f.a.userId, fn);
const ownerB = <T,>(fn: (q: Q) => Promise<T>) => as(f.b.userId, fn);
const setPlan = (facility: string, plan: string) => as(OP, (q) => q(`select public.platform_set_facility_plan($1, $2, 'monthly')`, [facility, plan]), "aal2");
const options = (user: string, facility = f.a.facilityId): Promise<Json> => as(user, async (q) => (await q(`select public.upgrade_options($1) as r`, [facility]))[0]!.r as Json);
const ask = (user: string, feature: string | null, facility = f.a.facilityId): Promise<Json> =>
  as(user, async (q) => (await q(`select public.upgrade_request_create($1, $2) as r`, [facility, feature]))[0]!.r as Json);
const rows = async (sql: string, p: unknown[] = []) => (await db.query<Json>(sql, p)).rows;
const keys = (o: Json) => (o.locked_features as Json[]).map((x) => x.key as string);
/** Features a plan includes that are built and switched on. Roadmap features are never offered, so a plan page never promises what does not exist. */
const planKeys = async (plan: string) => (await rows(`select pf.feature_key from public.plan_features pf join public.features ft on ft.key = pf.feature_key
                                                       where pf.plan_key = $1 and ft.release_status = 'enabled'`, [plan])).map((r) => r.feature_key as string);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const [id, e] of [[OP, "op"], [FM, "fm"], [FM_NONE, "fmnone"], [VIEWER, "viewer"]]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${e}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
  for (const [u, r] of [[FM, "facility_manager"], [FM_NONE, "facility_manager"], [VIEWER, "viewer"]]) await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, f.a.orgId, r]);
  for (const u of [FM, VIEWER]) await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [u, f.a.orgId, f.a.facilityId]);
});
afterAll(async () => { await db.close(); });

describe("what a facility could unlock", () => {
  it("the free pilot has everything, so nothing is offered", async () => {
    const o = await options(f.a.userId);
    expect(o.current.plan).toBe("pilot");
    expect(o.locked_features).toEqual([]);
    expect(o.next_plan).toBeNull();
    expect(o.can_upgrade).toBe(true);
  });

  it("Essential lists exactly the features a higher plan adds, each with the cheapest plan that unlocks it", async () => {
    await setPlan(f.a.facilityId, "starter");
    const o = await options(f.a.userId);
    expect(o.current.plan).toBe("starter");
    expect(o.next_plan.plan).toBe("professional");
    expect(o.next_plan.monthly_cents).toBeGreaterThan(0);
    // independent check: enabled features in some higher public plan, not in Essential
    const expected = (await rows(`
      select ft.key, (select pl.key from public.plan_features pf join public.plans pl on pl.key = pf.plan_key
                       where pf.feature_key = ft.key and pl.is_public and pl.sort_order > 1 order by pl.sort_order limit 1) as lowest
        from public.features ft
       where ft.release_status = 'enabled'
         and exists (select 1 from public.plan_features pf join public.plans pl on pl.key = pf.plan_key where pf.feature_key = ft.key and pl.is_public and pl.sort_order > 1)
         and not exists (select 1 from public.plan_features c where c.plan_key = 'starter' and c.feature_key = ft.key)`)) as { key: string; lowest: string }[];
    expect(expected.length).toBeGreaterThan(0);
    expect(keys(o).sort()).toEqual(expected.map((e) => e.key).sort());
    for (const e of expected) expect((o.locked_features as Json[]).find((x) => x.key === e.key)!.unlocked_by.plan, e.key).toBe(e.lowest);
    const mine = await planKeys("starter");
    for (const k of mine) expect(keys(o)).not.toContain(k);        // never lists what the plan already has
    expect(keys(o)).toContain("operations_report");
    const first = (o.locked_features as Json[])[0]!;
    expect(first).toMatchObject({ name: expect.any(String), description: expect.any(String) });
    expect(first.unlocked_by.monthly_cents).toBeGreaterThan(0);
  });

  it("features that are not built yet (roadmap) are never offered", async () => {
    const o = await options(f.a.userId);
    const roadmap = (await rows(`select key from public.features where release_status <> 'enabled'`)).map((r) => r.key as string);
    expect(roadmap.length).toBeGreaterThan(0);
    for (const k of roadmap) expect(keys(o)).not.toContain(k);
  });

  it("features that no plan includes yet are never offered (there is nothing to upgrade to)", async () => {
    const o = await options(f.a.userId);
    const unassigned = (await rows(`select ft.key from public.features ft where ft.release_status = 'enabled'
      and not exists (select 1 from public.plan_features pf join public.plans pl on pl.key = pf.plan_key where pf.feature_key = ft.key and pl.is_public)`)).map((r) => r.key as string);
    for (const k of unassigned) expect(keys(o)).not.toContain(k);
  });

  it("Standard lists only what Plus adds; Plus lists nothing and has no next plan", async () => {
    await setPlan(f.a.facilityId, "professional");
    const std = await options(f.a.userId);
    const plus = await planKeys("business"); const have = await planKeys("professional");
    expect(keys(std).sort()).toEqual(plus.filter((k) => !have.includes(k)).sort());
    expect(std.next_plan.plan).toBe("business");
    await setPlan(f.a.facilityId, "business");
    const top = await options(f.a.userId);
    expect(top.locked_features).toEqual([]);
    expect(top.next_plan).toBeNull();
  });

  it("an owner's temporary grant removes that feature from the list while it lasts", async () => {
    await setPlan(f.a.facilityId, "starter");
    const before = await options(f.a.userId);
    expect(keys(before)).toContain("operations_report");
    await db.query(`insert into public.entitlement_grants (org_id, facility_id, kind, feature_key, expires_at, reason, granted_by)
                    values ($1, $2, 'feature', 'operations_report', now() + interval '3 days', 'trial run', $3)`, [f.a.orgId, f.a.facilityId, OP]);
    expect(keys(await options(f.a.userId))).not.toContain("operations_report");
    await db.query(`update public.entitlement_grants set revoked_at = now() where facility_id = $1 and feature_key = 'operations_report'`, [f.a.facilityId]);
    expect(keys(await options(f.a.userId))).toContain("operations_report");
  });

  it("a restricted (unpaid) account does not see its own plan's features as locked, and is flagged so the page can say so", async () => {
    await db.query(`update public.org_billing set status = 'suspended' where org_id = $1`, [f.a.orgId]);
    const o = await options(f.a.userId);
    expect(o.restricted).toBe(true);
    for (const k of await planKeys("starter")) expect(keys(o)).not.toContain(k);
    await db.query(`update public.org_billing set status = 'active' where org_id = $1`, [f.a.orgId]);
    expect((await options(f.a.userId)).restricted).toBe(false);
  });

  it("reports item-limit usage, with warnings at 80% and 100%", async () => {
    const o0 = await options(f.a.userId);
    const limit = o0.usage.limit as number;
    expect(limit).toBeGreaterThan(0);
    const fillTo = async (n: number) => {
      let have = Number((await rows(`select count(*) n from public.assets where facility_id = $1 and status <> 'retired'`, [f.a.facilityId]))[0]!.n);
      while (have < n) await db.query(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, public._new_short_code($2), public._new_qr_token())`, [f.a.orgId, f.a.facilityId, `Fill ${have++}`]);
    };
    await fillTo(Math.ceil(limit * 0.8) - 1);
    expect(await options(f.a.userId).then((o) => [o.usage.near_limit, o.usage.at_limit])).toEqual([false, false]);
    await fillTo(Math.ceil(limit * 0.8));
    expect(await options(f.a.userId).then((o) => [o.usage.near_limit, o.usage.at_limit])).toEqual([true, false]);
    await fillTo(limit);
    const o = await options(f.a.userId);
    expect(o.usage).toMatchObject({ limit, active: limit, near_limit: true, at_limit: true });
  });

  it("the free pilot has no item limit, so no warning", async () => {
    await db.query(`delete from public.facility_entitlements where facility_id = $1`, [f.a.facilityId]);
    const o = await options(f.a.userId);
    expect(o.usage.limit).toBeNull();
    expect([o.usage.near_limit, o.usage.at_limit]).toEqual([false, false]);
    await setPlan(f.a.facilityId, "starter");
  });
});

describe("the lookup the server uses for a price quote", () => {
  it("is for the server only: no signed-in manager and no signed-out visitor can call it, and it names the subscription and facility count", async () => {
    await db.query(`update public.org_billing set stripe_subscription_id = 'sub_test123', status = 'active' where org_id = $1`, [f.a.orgId]);
    const r = await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: Json }>(`select public.upgrade_quote_info($1) as r`, [f.a.orgId])).rows[0]!.r);
    expect(r).toMatchObject({ subscription: "sub_test123", status: "active", quantity: expect.any(Number) });
    expect(r.quantity).toBeGreaterThanOrEqual(1);
    await expect(as(f.a.userId, (q) => q(`select public.upgrade_quote_info($1)`, [f.a.orgId]))).rejects.toThrow(/permission denied/i);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.upgrade_quote_info($1)`, [f.a.orgId]))).rejects.toThrow(/permission denied/i);
    await db.query(`update public.org_billing set stripe_subscription_id = null where org_id = $1`, [f.a.orgId]);
  });
});

describe("who may ask", () => {
  it("anyone who can see the facility, with or without the billing permission", async () => {
    expect((await options(FM)).can_upgrade).toBe(false);
    expect((await options(VIEWER)).can_upgrade).toBe(false);
    expect((await options(f.a.userId)).can_upgrade).toBe(true);
  });
  it("not a manager without access to that facility, nor another organisation, nor a signed-out visitor", async () => {
    await expect(options(FM_NONE)).rejects.toThrow(/Not authorised|permission|not allowed/i);
    await expect(options(f.b.userId)).rejects.toThrow(/Not authorised/i);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.upgrade_options($1)`, [f.a.facilityId]))).rejects.toThrow(/permission denied/i);
  });
  it("an unknown facility reveals nothing", async () => {
    await expect(options(f.a.userId, "00000000-0000-4000-8000-000000000000")).rejects.toThrow(/Not authorised/i);
  });
});

describe("asking the owner to upgrade", () => {
  it("a facility manager's request is recorded once, audited, and visible to the owner", async () => {
    expect(await ask(FM, "operations_report")).toEqual({ status: "recorded" });
    expect(await ask(FM, "operations_report")).toEqual({ status: "already_requested" });
    const audit = await rows(`select actor_email, detail from public.audit_log where action = 'upgrade_requested' and org_id = $1`, [f.a.orgId]);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_email: "fm@example.test", detail: "Asked for Operations report" });
    const list = (await owner(async (q) => (await q(`select public.upgrade_requests_list($1) as r`, [f.a.orgId]))[0]!.r)) as Json[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ facility: expect.any(String), kind: "feature", feature: "Operations report", requested_by: "fm@example.test" });
    expect((await options(FM)).requested).toEqual(["operations_report"]);
    expect((await options(VIEWER)).requested).toEqual([]);          // only the person who asked sees that they asked
  });
  it("can ask for a higher item limit; a different feature or a different person is a separate request", async () => {
    expect(await ask(FM, null)).toEqual({ status: "recorded" });
    expect(await ask(FM, null)).toEqual({ status: "already_requested" });
    expect(await ask(VIEWER, "operations_report")).toEqual({ status: "recorded" });
    const o = await options(FM);
    expect([...(o.requested as string[])].sort()).toEqual(["limit", "operations_report"]);
  });
  it("someone who can change the plan is told to do it themselves and nothing is recorded", async () => {
    const before = (await rows(`select count(*)::int n from public.upgrade_requests`))[0]!.n;
    expect(await ask(f.a.userId, "operations_report")).toEqual({ status: "can_upgrade" });
    expect((await rows(`select count(*)::int n from public.upgrade_requests`))[0]!.n).toBe(before);
  });
  it("nothing to unlock: a feature the plan has, a feature no plan includes, a pilot facility, or a made-up feature", async () => {
    expect(await ask(FM, "qr_collect_return")).toEqual({ status: "not_needed" });
    const unassigned = (await rows(`select ft.key from public.features ft where ft.release_status = 'enabled'
      and not exists (select 1 from public.plan_features pf join public.plans pl on pl.key = pf.plan_key where pf.feature_key = ft.key and pl.is_public) limit 1`))[0]?.key as string | undefined;
    if (unassigned) expect(await ask(FM, unassigned)).toEqual({ status: "not_needed" });
    await expect(ask(FM, "made_up_feature")).rejects.toThrow(/Unknown feature/);
    await db.query(`delete from public.facility_entitlements where facility_id = $1`, [f.a.facilityId]);   // back to the free pilot
    expect(await ask(FM, "recurring_tasks")).toEqual({ status: "not_needed" });
    expect(await ask(FM, null)).toEqual({ status: "not_needed" });
    await setPlan(f.a.facilityId, "starter");
  });
  it("is limited to ten requests a day per person", async () => {
    await db.query(`delete from public.upgrade_requests where requested_by = $1`, [VIEWER]);
    const feats = (await options(f.a.userId)).locked_features as Json[];
    expect(feats.length).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) await db.query(`insert into public.upgrade_requests (org_id, facility_id, kind, requested_by) values ($1, $2, 'limit', $3)`, [f.a.orgId, f.a.facilityId, VIEWER]);
    await db.query(`update public.upgrade_requests set created_at = now() - interval '3 days' where requested_by = $1`, [VIEWER]);
    expect(await ask(VIEWER, feats[0]!.key as string)).toEqual({ status: "recorded" });       // older than a day: not counted
    await db.query(`update public.upgrade_requests set created_at = now() where requested_by = $1`, [VIEWER]);
    expect(await ask(VIEWER, feats[1]!.key as string)).toEqual({ status: "rate_limited" });
  });
  it("only people who can change the plan see the requests, and only for their own organisation", async () => {
    await expect(as(FM, (q) => q(`select public.upgrade_requests_list($1)`, [f.a.orgId]))).rejects.toThrow();
    await expect(ownerB((q) => q(`select public.upgrade_requests_list($1)`, [f.a.orgId]))).rejects.toThrow();
  });
  it("the request table cannot be read or written directly by any app role", async () => {
    for (const role of ["authenticated", "anon", "service_role"] as const) {
      await expect(withRole(db, role, role === "authenticated" ? FM : null, (tx) => tx.query(`select * from public.upgrade_requests`)), role).rejects.toThrow(/permission denied/i);
      await expect(withRole(db, role, role === "authenticated" ? FM : null, (tx) => tx.query(`delete from public.upgrade_requests`)), role).rejects.toThrow(/permission denied/i);
    }
  });
  it("deleting an organisation still works with requests recorded", async () => {
    await db.query(`insert into public.upgrade_requests (org_id, facility_id, kind, requested_by) values ($1, $2, 'limit', $3)`, [f.b.orgId, f.b.facilityId, f.b.userId]);
    const name = (await rows(`select name from public.organizations where id = $1`, [f.b.orgId]))[0]!.name as string;
    await withRole(db, "service_role", null, (tx) => tx.query(`select public.delete_organisation($1, $2)`, [f.b.orgId, name]));
    expect((await rows(`select count(*)::int n from public.upgrade_requests where org_id = $1`, [f.b.orgId]))[0]!.n).toBe(0);
  });
});
