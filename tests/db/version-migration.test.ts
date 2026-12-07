/** Migration 20270101000400: moving a grandfathered customer to the newest price version, on purpose, one at a time. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
const OWNER_OP = "cccccccc-0000-4000-8000-0000000000b1";
const CUSTOMER = "cccccccc-0000-4000-8000-0000000000b2";
const asUser = <T,>(user: string, aal: "aal1" | "aal2", fn: (q: (s: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal, amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] })]);
    return fn(async (s, p) => (await tx.query(s, p)).rows as Row[]);
  });
const service = <T,>(fn: (q: (s: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Row[]));
let org = "";
let evt = 0;
const providerEvent = (plan: string, status = "active") =>
  db.query(`select public.apply_billing_event($1, 'customer.subscription.updated', $2::uuid, $3, $4, 'monthly', 'cus_x', 'sub_x', now() + interval '30 days', now() + make_interval(secs => $5))`, [`evt_g${++evt}`, org, plan, status, evt]);

beforeAll(async () => {
  db = await createDb();
  await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test'), ($2, 'cust@example.test')`, [OWNER_OP, CUSTOMER]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner')`, [OWNER_OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OWNER_OP]);
  org = ((await asUser(CUSTOMER, "aal1", (q) => q(`select public.create_organization_with_facility('Grand Co', 'Main', 'Australia/Sydney', 5, 'professional', 'monthly') as r`)))[0]!.r as { org_id: string }).org_id;
  await providerEvent("professional");                                                    // a paying Standard customer at $19.90 (version 1)
  // The owner publishes Standard v2 at $49.
  const monthly = 4900, annual = 49000, setup = 19900;
  await asUser(OWNER_OP, "aal2", async (q) => { await q(`select public.platform_plan_version_save('professional', 'Standard', $1, $2, $3, 30, 'D-053')`, [monthly, annual, setup]); });
  await service(async (q) => {
    for (const [k, i, a, id] of [["recurring", "monthly", monthly, "price_g_m1"], ["recurring", "annual", annual, "price_g_a1"], ["setup", "once", setup, "price_g_s1"]] as const)
      await q(`select public.record_stripe_price('professional', 2, $1, $2, $3, $4, false)`, [k, i, id, a]);
  });
  await asUser(OWNER_OP, "aal2", (q) => q(`select public.platform_plan_version_publish('professional', 2, null, false, 'D-053 prices approved')`));
});
afterAll(async () => { await db.close(); });

const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };

describe("controlled migration to the newest price version", () => {
  it("lists the grandfathered customer with their old and new price", async () => {
    const rows = (await asUser(OWNER_OP, "aal2", (q) => q(`select public.platform_version_migration_list() as r`)))[0]!.r as Row[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ org_id: org, plan_key: "professional", from_version: 1, to_version: 2, from_cents: 1990, to_cents: 4900 });
  });
  it("is for the platform owner only, and needs a fresh authenticator code and a reason", async () => {
    await refuses(() => asUser(CUSTOMER, "aal1", (q) => q(`select public.platform_version_migration_list()`)), /Not authorised/);
    await refuses(() => asUser(CUSTOMER, "aal1", (q) => q(`select public.platform_version_migrate_prepare($1, 'because I said so')`, [org])), /Not authorised/);
    await refuses(() => asUser(OWNER_OP, "aal2", (q) => q(`select public.platform_version_migrate_prepare($1, 'no')`, [org])), /reason/);
    await refuses(() => withRole(db, "authenticated", OWNER_OP, async (tx) => { await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: OWNER_OP, aal: "aal2", amr: [] })]); await tx.query(`select public.platform_version_migrate_prepare($1, 'a good reason')`, [org]); }), /authenticator code/);
    expect((await db.query(`select 1 from public.platform_audit_log where action = 'plan_version_migration'`)).rows).toHaveLength(0);
  });
  it("service role and customers cannot call it directly", async () => {
    await refuses(() => service((q) => q(`select public.platform_version_migrate_prepare($1, 'a good reason')`, [org])), /permission denied/);
  });
  it("prepares the move, audits it, and returns only what the server needs", async () => {
    const r = (await asUser(OWNER_OP, "aal2", (q) => q(`select public.platform_version_migrate_prepare($1, 'Grandfathering ended, 60 days notice given') as r`, [org])))[0]!.r;
    expect(r).toEqual({ org_id: org, plan: "professional", interval: "monthly", subscription: "sub_x", to_version: 2, quantity: 1 });
    const audit = (await db.query(`select detail from public.platform_audit_log where action = 'plan_version_migration'`)).rows as Row[];
    expect(audit).toHaveLength(1);
    expect(String(audit[0]!.detail)).toContain("v1 to v2");
  });
  it("once Stripe confirms the new price, the customer is stamped on version 2 and drops off the list", async () => {
    await service((q) => q(`select public.stamp_plan_version($1, 'price_g_m1')`, [org]));
    expect((await asUser(OWNER_OP, "aal2", (q) => q(`select public.platform_version_migration_list() as r`)))[0]!.r).toEqual([]);
    await refuses(() => asUser(OWNER_OP, "aal2", (q) => q(`select public.platform_version_migrate_prepare($1, 'a good reason')`, [org])), /already on the newest/);
  });
  it("refuses a customer with no active subscription", async () => {
    await refuses(() => asUser(OWNER_OP, "aal2", (q) => q(`select public.platform_version_migrate_prepare($1, 'a good reason')`, ["00000000-0000-4000-8000-000000000999"])), /no active subscription/);
  });
});
