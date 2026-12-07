/**
 * Stage 1, part 1 (migration 20270101000100): plan versions, Stripe price records, publishing and scheduling, grandfathering,
 * setup fee waivers. Real migrations on PGlite with emulated Supabase roles.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const U = {
  owner: "cccccccc-0000-4000-8000-0000000000a1",
  ownerNoCode: "cccccccc-0000-4000-8000-0000000000a2",
  service: "cccccccc-0000-4000-8000-0000000000a3",
  customer: "cccccccc-0000-4000-8000-0000000000a4",
};
/** A signed-in session. `fresh` = authenticator used just now; `aal` = the assurance level of the session. */
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, opts: { aal?: "aal1" | "aal2"; fresh?: boolean } = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const aal = opts.aal ?? "aal2";
    const amr = opts.fresh === false ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal, amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]);
  });
const owner = <T,>(fn: (q: Q) => Promise<T>) => as(U.owner, fn);
const service = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const one = async (q: Q, sql: string, p: unknown[] = []) => (await q(sql, p))[0]!.r;

let n = 0;
const price = () => `price_test_${++n}_abcdef`;
type Plan = "starter" | "professional" | "business";
const version = async (plan: string, v: number) => (await db.query<Row>(`select * from public.plan_versions where plan_key = $1 and version = $2`, [plan, v])).rows[0]!;
const plan = async (key: string) => (await db.query<Row>(`select * from public.plans where key = $1`, [key])).rows[0]!;
/** Give a version its Stripe prices the way the server does, skipping any slot that already has one. */
const recordPrices = async (p: Plan, v: number, livemode = false, setup = true) => {
  const row = await version(p, v);
  const slots: [string, string, number][] = [["recurring", "monthly", row.monthly_cents as number], ["recurring", "annual", row.annual_cents as number]];
  if (setup) slots.push(["setup", "once", row.setup_fee_cents as number]);
  for (const [kind, interval, amount] of slots) {
    const have = (await db.query(`select 1 from public.stripe_prices where plan_key = $1 and version = $2 and kind = $3 and interval = $4 and livemode = $5`, [p, v, kind, interval, livemode])).rows.length;
    if (!have) await service((q) => q(`select public.record_stripe_price($1, $2, $3, $4, $5, $6, $7)`, [p, v, kind, interval, price(), amount, livemode]));
  }
};

beforeAll(async () => {
  db = await createDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'owner'), ($3, 'service_admin')`, [U.owner, U.ownerNoCode, U.service]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified'), ($3, 'verified')`, [U.owner, U.ownerNoCode, U.service]);
});
afterAll(async () => { await db.close(); });

describe("what the migration sets up (nothing changes for customers)", () => {
  it("backfills today's prices as published version 1 and leaves the plans table untouched", async () => {
    for (const [key, name, monthly, assets] of [["starter", "Essential", 990, 10], ["professional", "Standard", 1990, 30], ["business", "Plus", 3990, 100]] as const) {
      const v = await version(key, 1);
      expect(v).toMatchObject({ status: "published", display_name: name, monthly_cents: monthly, max_assets: assets, setup_fee_cents: 0 });
      expect(await plan(key)).toMatchObject({ name, monthly_cents: monthly, version: 1 });
    }
  });
  it("stores the D-053 prices as drafts only, with the owner's amounts", async () => {
    const want = { starter: [2900, 9900, 10, "Essential"], professional: [4900, 19900, 30, "Standard"], business: [8900, 29900, 100, "Professional"] } as const;
    for (const [key, [monthly, setup, assets, name]] of Object.entries(want)) {
      expect(await version(key, 2)).toMatchObject({ status: "draft", monthly_cents: monthly, annual_cents: monthly * 10, setup_fee_cents: setup, max_assets: assets, display_name: name });
    }
  });
  it("gives every existing subscriber the version they started on, and removes the stale trial setting", async () => {
    expect((await db.query<Row>(`select int_value from public.commercial_settings where key = 'trial_days'`)).rows[0]!.int_value).toBe(0);
    const cat = (await db.query<{ r: { trial_days: number; plans: { key: string; monthly_cents: number; setup_fee_cents: number }[] } }>(`select public.get_plan_catalogue() as r`)).rows[0]!.r;
    expect(cat.trial_days).toBe(0);
    expect(cat.plans.map((p) => [p.key, p.monthly_cents, p.setup_fee_cents])).toEqual([["starter", 990, 0], ["professional", 1990, 0], ["business", 3990, 0]]);
  });
});

describe("who may use the pricing functions", () => {
  it("only the platform owner, with the authenticator; never a customer, a service administrator or a password-only session", async () => {
    const save = (user: string, opts: { aal?: "aal1" | "aal2"; fresh?: boolean } = {}) =>
      as(user, (q) => q(`select public.platform_plan_version_save('starter', 'Essential', 2900, 29000, 9900, 10, null) as r`), opts);
    await expect(save(U.customer)).rejects.toThrow(/Not authorised/);
    await expect(save(U.service)).rejects.toThrow(/Not authorised/);
    await expect(save(U.owner, { aal: "aal1" })).rejects.toThrow(/Not authorised/);
    await expect(as(U.customer, (q) => q(`select public.platform_pricing_overview() as r`))).rejects.toThrow(/Not authorised/);
    await expect(as(U.service, (q) => q(`select public.platform_pricing_overview() as r`))).rejects.toThrow(/Not authorised/);
  });
  it("changes need a code entered in the last 10 minutes, but reading does not", async () => {
    await expect(as(U.owner, (q) => q(`select public.platform_plan_version_save('starter', 'Essential', 2900, 29000, 9900, 10, null) as r`), { fresh: false })).rejects.toThrow(/authenticator code again/);
    await expect(as(U.owner, (q) => q(`select public.platform_plan_version_publish('starter', 2, null, false, 'Go live now') as r`), { fresh: false })).rejects.toThrow(/authenticator code again/);
    await expect(as(U.owner, (q) => q(`select public.platform_plan_version_stripe_needs('starter', 2) as r`), { fresh: false })).rejects.toThrow(/authenticator code again/);
    await expect(as(U.owner, (q) => q(`select public.platform_setup_fee_waive(gen_random_uuid(), 'Pilot partner') as r`), { fresh: false })).rejects.toThrow(/authenticator code again/);
    const o = (await as(U.owner, (q) => one(q, `select public.platform_pricing_overview() as r`), { fresh: false })) as { plans: { key: string; versions: unknown[] }[] };
    expect(o.plans.map((p) => p.key)).toEqual(["starter", "professional", "business"]);
  });
  it("the server-only functions are closed to every signed-in role", async () => {
    await expect(as(U.owner, (q) => q(`select public.record_stripe_price('starter', 2, 'recurring', 'monthly', 'price_abcdef', 2900, false)`))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select public.plan_versions_activate_due()`))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select public.stamp_plan_version(gen_random_uuid(), 'price_abcdef')`))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.stripe_price_ids('starter', false)`))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select * from public.plan_versions`))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select * from public.stripe_prices`))).rejects.toThrow(/permission denied/);
  });
});

describe("drafts", () => {
  it("saving replaces the one open draft instead of piling up versions, validates every field, and audits", async () => {
    const v = await owner((q) => one(q, `select public.platform_plan_version_save('starter', 'Essential', 3000, 30000, 10000, 12, 'Raised') as r`));
    expect(v).toBe(2);
    expect(await version("starter", 2)).toMatchObject({ monthly_cents: 3000, annual_cents: 30000, setup_fee_cents: 10000, max_assets: 12, note: "Raised", status: "draft" });
    await owner((q) => q(`select public.platform_plan_version_save('starter', 'Essential', 2900, 29000, 9900, 10, 'D-053') as r`));
    expect((await db.query<Row>(`select count(*)::int as c from public.plan_versions where plan_key = 'starter'`)).rows[0]!.c).toBe(2);
    const bad = (sql: string) => owner((q) => q(sql));
    await expect(bad(`select public.platform_plan_version_save('starter', 'E', 2900, 29000, 9900, 10, null)`)).rejects.toThrow(/display name/);
    await expect(bad(`select public.platform_plan_version_save('starter', 'Essential', -1, 29000, 9900, 10, null)`)).rejects.toThrow(/whole cents/);
    await expect(bad(`select public.platform_plan_version_save('starter', 'Essential', null, 29000, 9900, 10, null)`)).rejects.toThrow(/whole cents/);
    await expect(bad(`select public.platform_plan_version_save('starter', 'Essential', 2900, 29000, 9900, 0, null)`)).rejects.toThrow(/item limit/);
    await expect(bad(`select public.platform_plan_version_save('pilot', 'Pilot', 0, 0, 0, null, null)`)).rejects.toThrow(/Unknown plan/);
    const log = (await db.query<Row>(`select detail from public.platform_audit_log where action = 'plan_version_saved' order by id`)).rows;
    expect(log.length).toBeGreaterThanOrEqual(2);
    expect(String(log[0]!.detail)).toContain("starter v2");
  });
  it("a draft with Stripe prices can no longer change an amount (the prices belong to those amounts) but can change its note", async () => {
    await recordPrices("starter", 2);
    await expect(owner((q) => q(`select public.platform_plan_version_save('starter', 'Essential', 3100, 29000, 9900, 10, null)`))).rejects.toThrow(/already exist in Stripe/);
    await owner((q) => q(`select public.platform_plan_version_save('starter', 'Essential', 2900, 29000, 9900, 10, 'Same amounts, new note')`));
    expect((await version("starter", 2)).note).toBe("Same amounts, new note");
  });
});

describe("Stripe products", () => {
  it("one per plan, kind and mode; a race converges on the stored one; closed to signed-in roles; append-only", async () => {
    const rec = (plan: string, kind: string, id: string, live = false) => service(async (q) => (await q(`select public.record_stripe_product($1, $2, $3, $4) as r`, [plan, kind, id, live]))[0]!.r);
    expect(await service(async (q) => (await q(`select public.stripe_product_for('starter', 'plan', false) as r`))[0]!.r)).toBeNull();
    expect(await rec("starter", "plan", "prod_first_1234")).toBe("prod_first_1234");
    expect(await rec("starter", "plan", "prod_second_1234")).toBe("prod_first_1234");   // the second caller gets the stored product, not its own
    expect(await rec("starter", "plan", "prod_live_1234", true)).toBe("prod_live_1234");   // live mode is separate
    expect(await rec("starter", "setup", "prod_setup_1234")).toBe("prod_setup_1234");
    expect(await service(async (q) => (await q(`select public.stripe_product_for('starter', 'plan', false) as r`))[0]!.r)).toBe("prod_first_1234");
    await expect(rec("pilot", "plan", "prod_pilot_1234")).rejects.toThrow(/Unknown plan/);
    await expect(rec("starter", "bogus", "prod_bogus_1234")).rejects.toThrow();
    await expect(rec("professional", "plan", "not-a-product")).rejects.toThrow();
    await expect(as(U.owner, (q) => q(`select public.record_stripe_product('starter', 'plan', 'prod_x_12345', false)`))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select public.stripe_product_for('starter', 'plan', false)`))).rejects.toThrow(/permission denied/);
    await expect(db.query(`update public.stripe_products set livemode = true`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.stripe_products`)).rejects.toThrow(/append-only/);
  });
});

describe("Stripe price records", () => {
  it("must match the version's amount and are one per slot and mode", async () => {
    const rec = (p: Plan, v: number, kind: string, interval: string, id: string, amount: number, live = false) =>
      service((q) => q(`select public.record_stripe_price($1, $2, $3, $4, $5, $6, $7) as r`, [p, v, kind, interval, id, amount, live]));
    await expect(rec("professional", 2, "recurring", "monthly", price(), 1234)).rejects.toThrow(/does not match/);
    await expect(rec("professional", 2, "recurring", "once", price(), 4900)).rejects.toThrow();
    await expect(rec("professional", 2, "setup", "monthly", price(), 19900)).rejects.toThrow(/does not match/);
    await expect(rec("professional", 9, "recurring", "monthly", price(), 4900)).rejects.toThrow(/Unknown plan version/);
    const id = price();
    expect((await rec("professional", 2, "recurring", "monthly", id, 4900))[0]!.r).toBe("recorded");
    expect((await rec("professional", 2, "recurring", "monthly", id, 4900))[0]!.r).toBe("duplicate");   // a retry after a lost reply
    await expect(rec("professional", 2, "recurring", "monthly", price(), 4900)).rejects.toThrow(/already recorded/);
    expect((await rec("professional", 2, "recurring", "monthly", price(), 4900, true))[0]!.r).toBe("recorded");   // live mode is its own slot
  });
  it("are append-only", async () => {
    await expect(db.query(`update public.stripe_prices set amount_cents = 1`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.stripe_prices`)).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.stripe_prices cascade`)).rejects.toThrow(/append-only/);
  });
  it("tell the server exactly what to create, from the database", async () => {
    const needs = (await owner((q) => one(q, `select public.platform_plan_version_stripe_needs('business', 2) as r`))) as { prices: { kind: string; interval: string; amount_cents: number }[] };
    expect(needs.prices).toEqual([
      { kind: "recurring", interval: "monthly", amount_cents: 8900 },
      { kind: "recurring", interval: "annual", amount_cents: 89000 },
      { kind: "setup", interval: "once", amount_cents: 29900 },
    ]);
    await expect(owner((q) => q(`select public.platform_plan_version_stripe_needs('business', 1)`))).rejects.toThrow(/unpublished/);
  });
});

describe("publishing", () => {
  it("refuses to publish without the Stripe prices for the chosen mode, or without a reason", async () => {
    const pub = (p: string, v: number, live = false, reason = "Go live") => owner((q) => q(`select public.platform_plan_version_publish($1, $2, null, $3, $4) as r`, [p, v, live, reason]));
    await expect(pub("business", 2)).rejects.toThrow(/Create the Stripe prices/);
    await recordPrices("business", 2, false, false);          // monthly and annual only; the setup fee price is missing
    await expect(pub("business", 2)).rejects.toThrow(/Create the Stripe prices/);
    await expect(pub("professional", 2, false)).rejects.toThrow(/Create the Stripe prices/);   // only the monthly price was recorded above
    await expect(pub("business", 2, true)).rejects.toThrow(/Create the Stripe prices/);        // test-mode prices do not satisfy live mode
    await expect(pub("starter", 2, false, "no")).rejects.toThrow(/reason/);
    expect((await plan("business")).monthly_cents).toBe(3990);
  });
  it("publishing swaps the plan's price and name at once, retires the old version, writes price history and audits", async () => {
    await recordPrices("business", 2, false, true);           // the missing setup fee price arrives
    const r = await owner((q) => one(q, `select public.platform_plan_version_publish('business', 2, null, false, 'D-053 prices approved') as r`));
    expect(r).toBe("published");
    expect(await plan("business")).toMatchObject({ name: "Professional", monthly_cents: 8900, annual_cents: 89000, version: 2, max_assets: 100 });
    expect(await version("business", 1)).toMatchObject({ status: "retired" });
    expect(await version("business", 2)).toMatchObject({ status: "published" });
    const hist = (await db.query<Row>(`select version, monthly_cents from public.plan_price_history where plan_key = 'business' order by version`)).rows;
    expect(hist).toEqual([{ version: 1, monthly_cents: 3990 }, { version: 2, monthly_cents: 8900 }]);
    const cat = (await db.query<{ r: { plans: { key: string; name: string; monthly_cents: number; setup_fee_cents: number }[] } }>(`select public.get_plan_catalogue() as r`)).rows[0]!.r;
    expect(cat.plans.find((p) => p.key === "business")).toMatchObject({ name: "Professional", monthly_cents: 8900, setup_fee_cents: 29900 });
    expect(cat.plans.find((p) => p.key === "starter")).toMatchObject({ monthly_cents: 990, setup_fee_cents: 0 });   // untouched plans did not move
    expect((await db.query<Row>(`select detail from public.platform_audit_log where action = 'plan_version_published'`)).rows.map((x) => x.detail)).toEqual(["business v2: D-053 prices approved"]);
  });
  it("a published version is frozen: amounts, name and limits cannot be edited, and it cannot be re-published or deleted", async () => {
    await expect(db.query(`update public.plan_versions set monthly_cents = 1 where plan_key = 'business' and version = 2`)).rejects.toThrow(/cannot be edited/);
    await expect(db.query(`update public.plan_versions set max_assets = 5 where plan_key = 'business' and version = 1`)).rejects.toThrow(/cannot be edited/);
    await expect(db.query(`update public.plan_versions set status = 'draft' where plan_key = 'business' and version = 2`)).rejects.toThrow(/not allowed/);
    await expect(db.query(`update public.plan_versions set status = 'published' where plan_key = 'business' and version = 1`)).rejects.toThrow(/not allowed|cannot change/);
    await expect(db.query(`delete from public.plan_versions`)).rejects.toThrow(/never deleted/);
    await expect(db.query(`truncate public.plan_versions cascade`)).rejects.toThrow(/never deleted/);
    await expect(db.query(`update public.plan_versions set version = 9 where plan_key = 'business' and version = 2`)).rejects.toThrow(/identity/);
    await expect(owner((q) => q(`select public.platform_plan_version_publish('business', 2, null, false, 'Again please')`))).rejects.toThrow(/Only a draft/);
  });
  it("two published versions of one plan cannot exist at the same time", async () => {
    await expect(db.query(`update public.plan_versions set status = 'published' where plan_key = 'starter' and version = 2`)).rejects.toThrow(/duplicate key/);
  });
});

describe("grandfathering and limits", () => {
  it("customers on the old version stay on it (the version they started on is kept), new ones are stamped by price", async () => {
    // Two customers. One started on Plus v1 (backfilled); one arrives after v2 is live through a v2 Stripe price.
    await db.query(`insert into public.organizations (id, name) values ('11111111-0000-4000-8000-000000000001', 'Old Co'), ('11111111-0000-4000-8000-000000000002', 'New Co')`);
    await db.query(`insert into public.org_billing (org_id, plan_key, status, interval, plan_version) values
      ('11111111-0000-4000-8000-000000000001', 'business', 'active', 'monthly', 1), ('11111111-0000-4000-8000-000000000002', 'business', 'active', 'monthly', null)`);
    const v2 = (await db.query<Row>(`select stripe_price_id from public.stripe_prices where plan_key = 'business' and version = 2 and interval = 'monthly' and livemode = false`)).rows[0]!.stripe_price_id as string;
    expect(await service(async (q) => (await q(`select public.stamp_plan_version('11111111-0000-4000-8000-000000000002', $1) as r`, [v2]))[0]!.r)).toBe(true);
    expect(await service(async (q) => (await q(`select public.stamp_plan_version('11111111-0000-4000-8000-000000000002', $1) as r`, [v2]))[0]!.r)).toBe(false);   // nothing to change the second time
    expect(await service(async (q) => (await q(`select public.stamp_plan_version('11111111-0000-4000-8000-000000000001', 'price_unknown_abc') as r`))[0]!.r)).toBe(false);   // a price we did not create
    const rows = (await db.query<Row>(`select org_id, plan_version from public.org_billing where org_id::text like '11111111%' order by org_id`)).rows;
    expect(rows.map((r) => r.plan_version)).toEqual([1, 2]);
    // A price of one plan never stamps a customer on another plan.
    const starterPrice = (await db.query<Row>(`select stripe_price_id from public.stripe_prices where plan_key = 'starter' and interval = 'monthly'`)).rows[0]!.stripe_price_id as string;
    expect(await service(async (q) => (await q(`select public.stamp_plan_version('11111111-0000-4000-8000-000000000001', $1) as r`, [starterPrice]))[0]!.r)).toBe(false);
  });
  it("looks up which plan and version a Stripe price belongs to, and the published prices per mode", async () => {
    const v2 = (await db.query<Row>(`select stripe_price_id from public.stripe_prices where plan_key = 'business' and version = 2 and interval = 'annual'`)).rows[0]!.stripe_price_id as string;
    expect(await service(async (q) => (await q(`select public.plan_for_stripe_price($1) as r`, [v2]))[0]!.r)).toEqual({ plan_key: "business", version: 2 });
    expect(await service(async (q) => (await q(`select public.plan_for_stripe_price('price_nope_1234') as r`))[0]!.r)).toBeNull();
    const test = (await service(async (q) => (await q(`select public.stripe_price_ids('business', false) as r`))[0]!.r)) as Record<string, unknown>;
    expect(test).toMatchObject({ version: 2, setup_fee_cents: 29900 });
    expect(test.monthly).toMatch(/^price_/); expect(test.annual).toMatch(/^price_/); expect(test.setup).toMatch(/^price_/);
    const live = (await service(async (q) => (await q(`select public.stripe_price_ids('business', true) as r`))[0]!.r)) as Record<string, unknown>;
    expect(live).toMatchObject({ monthly: null, annual: null, setup: null });   // nothing created in live mode: the server must not pretend
    expect(await service(async (q) => (await q(`select public.stripe_price_ids('starter', false) as r`))[0]!.r)).toMatchObject({ version: 1, monthly: null, setup: null });   // legacy v1: prices come from settings
  });
  it("refuses a new version with a different item limit while customers pay on the old one", async () => {
    await owner((q) => q(`select public.platform_plan_version_save('professional', 'Standard', 4900, 49000, 19900, 40, 'More items')`));
    await recordPrices("professional", 2, false, true);
    await db.query(`insert into public.organizations (id, name) values ('11111111-0000-4000-8000-000000000003', 'Std Co')`);
    await db.query(`insert into public.org_billing (org_id, plan_key, status, interval, plan_version) values ('11111111-0000-4000-8000-000000000003', 'professional', 'active', 'monthly', 1)`);
    await expect(owner((q) => q(`select public.platform_plan_version_publish('professional', 2, null, false, 'Try raising the limit')`))).rejects.toThrow(/item limit differs/);
    await owner((q) => q(`select public.platform_plan_version_save('professional', 'Standard', 4900, 49000, 19900, 30, 'D-053 prices')`));   // limit back to 30: now allowed
    expect(await owner((q) => one(q, `select public.platform_plan_version_publish('professional', 2, null, false, 'D-053 prices approved') as r`))).toBe("published");
    expect(await plan("professional")).toMatchObject({ monthly_cents: 4900, max_assets: 30 });
    // The existing customer still shows the version they started on.
    expect((await db.query<Row>(`select plan_version from public.org_billing where org_id = '11111111-0000-4000-8000-000000000003'`)).rows[0]!.plan_version).toBe(1);
    const o = (await owner((q) => one(q, `select public.platform_pricing_overview() as r`))) as { plans: { key: string; versions: { version: number; subscribers: number }[] }[] };
    expect(o.plans.find((p) => p.key === "professional")!.versions.map((v) => [v.version, v.subscribers])).toEqual([[2, 0], [1, 1]]);
  });
});

describe("scheduled changes", () => {
  it("a future date schedules instead of publishing; the scheduler publishes it once its time comes, and only then", async () => {
    await owner((q) => q(`select public.platform_plan_version_save('starter', 'Essential', 2900, 29000, 9900, 10, 'Scheduled')`));
    const when = new Date(Date.now() + 3 * 86_400_000).toISOString();
    expect(await owner((q) => one(q, `select public.platform_plan_version_publish('starter', 2, $1, false, 'Start of next billing cycle') as r`, [when]))).toBe("scheduled");
    expect(await version("starter", 2)).toMatchObject({ status: "scheduled" });
    expect((await plan("starter")).monthly_cents).toBe(990);
    expect(await service(async (q) => (await q(`select public.plan_versions_activate_due() as r`))[0]!.r)).toBe(0);   // not due yet
    // a scheduled version is frozen, and a second open version is refused
    await expect(owner((q) => q(`select public.platform_plan_version_save('starter', 'Essential', 3000, 30000, 9900, 10, null)`))).rejects.toThrow(/already scheduled/);
    await expect(db.query(`update public.plan_versions set monthly_cents = 1 where plan_key = 'starter' and version = 2`)).rejects.toThrow(/cannot be edited/);
    // time passes
    await db.query(`alter table public.plan_versions disable trigger plan_versions_guard`);
    await db.query(`update public.plan_versions set effective_from = now() - interval '1 minute' where plan_key = 'starter' and version = 2`);
    await db.query(`alter table public.plan_versions enable trigger plan_versions_guard`);
    expect(await service(async (q) => (await q(`select public.plan_versions_activate_due() as r`))[0]!.r)).toBe(1);
    expect(await service(async (q) => (await q(`select public.plan_versions_activate_due() as r`))[0]!.r)).toBe(0);   // running twice does nothing more
    expect(await plan("starter")).toMatchObject({ monthly_cents: 2900, version: 2, name: "Essential" });
    expect(await version("starter", 1)).toMatchObject({ status: "retired" });
  });
  it("a scheduled version can be discarded before its time, and stays in history as retired", async () => {
    await owner((q) => q(`select public.platform_plan_version_save('professional', 'Standard', 5900, 59000, 19900, 30, 'Later')`));
    await recordPrices("professional", 3, false, true);
    const when = new Date(Date.now() + 86_400_000).toISOString();
    await owner((q) => q(`select public.platform_plan_version_publish('professional', 3, $1, false, 'Planned rise')`, [when]));
    await expect(owner((q) => q(`select public.platform_plan_version_discard('professional', 3, 'no')`))).rejects.toThrow(/reason/);
    await owner((q) => q(`select public.platform_plan_version_discard('professional', 3, 'Owner changed their mind')`));
    expect(await version("professional", 3)).toMatchObject({ status: "retired" });
    expect(await service(async (q) => (await q(`select public.plan_versions_activate_due() as r`))[0]!.r)).toBe(0);
    await expect(owner((q) => q(`select public.platform_plan_version_discard('professional', 2, 'Trying to discard a live version')`))).rejects.toThrow(/Only a draft or scheduled/);
  });
});

describe("setup fee waiver", () => {
  const ORG = "22222222-0000-4000-8000-000000000001";
  beforeAll(async () => {
    await db.query(`insert into public.organizations (id, name) values ($1, 'Waive Co')`, [ORG]);
    await db.query(`insert into public.org_billing (org_id, plan_key, status, interval) values ($1, 'starter', 'incomplete', 'monthly')`, [ORG]);
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'owner')`, [U.customer, ORG]);
  });
  const dueFor = () => as(U.customer, async (q) => ((await one(q, `select public.get_activation_status($1) as r`, [ORG])) as { setup_fee_due: boolean; setup_fee_waived: boolean }), { aal: "aal1", fresh: false });
  it("the fee is due until the owner waives it, with a reason, once, and it is audited", async () => {
    expect(await dueFor()).toMatchObject({ setup_fee_due: true, setup_fee_waived: false });
    await expect(as(U.customer, (q) => q(`select public.platform_setup_fee_waive($1, 'I would like free please')`, [ORG]))).rejects.toThrow(/Not authorised/);   // the customer cannot waive their own fee
    await expect(owner((q) => q(`select public.platform_setup_fee_waive($1, 'no')`, [ORG]))).rejects.toThrow(/reason/);
    await expect(owner((q) => q(`select public.platform_setup_fee_waive(gen_random_uuid(), 'Pilot partner')`))).rejects.toThrow(/no billing record/);
    await owner((q) => q(`select public.platform_setup_fee_waive($1, 'Pilot partner, agreed by the owner')`, [ORG]));
    expect(await dueFor()).toMatchObject({ setup_fee_due: false, setup_fee_waived: true });
    await expect(owner((q) => q(`select public.platform_setup_fee_waive($1, 'Waive it again')`, [ORG]))).rejects.toThrow(/already waived/);
    expect((await db.query<Row>(`select detail from public.platform_audit_log where action = 'setup_fee_waived'`)).rows).toHaveLength(1);
  });
  it("the operator can list who is still eligible, and a customer cannot", async () => {
    const list = (await owner((q) => one(q, `select public.platform_setup_fee_candidates() as r`))) as { org_id: string; org_name: string }[];
    expect(list.map((r) => r.org_name)).not.toContain("Waive Co");   // already waived above
    await expect(as(U.customer, (q) => q(`select public.platform_setup_fee_candidates()`))).rejects.toThrow(/Not authorised/);
    const O3 = "22222222-0000-4000-8000-000000000003";
    await db.query(`insert into public.organizations (id, name) values ($1, 'Eligible Co')`, [O3]);
    await db.query(`insert into public.org_billing (org_id, plan_key, status, interval) values ($1, 'professional', 'incomplete', 'monthly')`, [O3]);
    const after = (await owner((q) => one(q, `select public.platform_setup_fee_candidates() as r`))) as { org_name: string; plan_key: string }[];
    expect(after).toContainEqual({ org_id: O3, org_name: "Eligible Co", plan_key: "professional" });
  });
  it("cannot be waived after the fee was paid or the account is active", async () => {
    const O2 = "22222222-0000-4000-8000-000000000002";
    await db.query(`insert into public.organizations (id, name) values ($1, 'Paid Co')`, [O2]);
    await db.query(`insert into public.org_billing (org_id, plan_key, status, interval, activated_at, setup_fee_paid_at) values ($1, 'starter', 'active', 'monthly', now(), now())`, [O2]);
    await expect(owner((q) => q(`select public.platform_setup_fee_waive($1, 'Too late for this one')`, [O2]))).rejects.toThrow(/already been paid/);
  });
});
