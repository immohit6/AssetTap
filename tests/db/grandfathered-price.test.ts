/** Migration 20270101000200: a customer on an older price version is previewed and recorded at the price they pay, not today's price. */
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

describe("customers on an older price version", () => {
  it("the plans table now says $49, but the existing customer's preview shows what they actually pay ($19.90)", async () => {
    expect((await db.query<Row>(`select monthly_cents from public.plans where key = 'professional'`)).rows[0]!.monthly_cents).toBe(4900);
    const p = (await asUser(CUSTOMER, "aal1", (q) => q(`select public.plan_change_preview($1, 'business', 'monthly') as r`, [org])))[0]!.r as {
      current: { price_cents: number }; new: { price_cents: number }; monthly_change_cents: number };
    expect(p.current.price_cents).toBe(1990);
    expect(p.new.price_cents).toBe(3990);
    expect(p.monthly_change_cents).toBe(2000);   // 39.90 - 19.90, not 39.90 - 49.00
  });
  it("a customer with no recorded version is treated as an original (version 1) subscription", async () => {
    await db.query(`update public.org_billing set plan_version = null where org_id = $1`, [org]);
    const p = (await asUser(CUSTOMER, "aal1", (q) => q(`select public.plan_change_preview($1, 'business', 'monthly') as r`, [org])))[0]!.r as { current: { price_cents: number } };
    expect(p.current.price_cents).toBe(1990);
    await db.query(`update public.org_billing set plan_version = 1 where org_id = $1`, [org]);
  });
  it("the recorded change history uses the old price they paid, and the new plan's current price", async () => {
    await providerEvent("business");
    const row = (await db.query<Row>(`select old_price_cents, new_price_cents, monthly_revenue_change_cents from public.plan_changes where org_id = $1`, [org])).rows[0]!;
    expect(row).toMatchObject({ old_price_cents: 1990, new_price_cents: 3990, monthly_revenue_change_cents: 2000 });
  });
  it("a customer who moved to the new version is priced at it", async () => {
    await db.query(`update public.org_billing set plan_key = 'professional', plan_version = 2 where org_id = $1`, [org]);
    const p = (await asUser(CUSTOMER, "aal1", (q) => q(`select public.plan_change_preview($1, 'starter', 'monthly') as r`, [org])))[0]!.r as { current: { price_cents: number } };
    expect(p.current.price_cents).toBe(4900);
  });
});
