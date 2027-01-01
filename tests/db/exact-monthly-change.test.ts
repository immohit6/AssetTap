/**
 * Migration 20270121000100: the monthly income change of a plan change adds up exactly. Each side's monthly total for all facilities is
 * worked out exactly (yearly prices divided by 12) and rounded once; the change is the difference. Before, rounding per facility and then
 * multiplying could leave it a cent or more out.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
const OWNER = "dddddddd-0000-4000-8000-0000000000c1";
const as = <T,>(fn: (q: (s: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "authenticated", OWNER, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Row[]));
const val = async (sql: string, p: unknown[] = []) => (await db.query<{ v: unknown }>(sql, p)).rows[0]!.v;
let org = "";
let evt = 0;
const providerEvent = (plan: string, interval: string) =>
  db.query(`select public.apply_billing_event($1, 'customer.subscription.updated', $2::uuid, $3, 'active', $4, 'cus_x', 'sub_x', now() + interval '30 days', now() + make_interval(secs => $5))`,
    [`evt_x${++evt}`, org, plan, interval, evt]);

beforeAll(async () => {
  db = await createDb();
  await db.query(`insert into auth.users (id, email) values ($1, 'owner@example.test')`, [OWNER]);
  org = ((await as((q) => q(`select public.create_organization_with_facility('Exact Co', 'North', 'Australia/Sydney', 5, 'starter', 'monthly') as r`)))[0]!.r as { org_id: string }).org_id;
  await providerEvent("starter", "monthly");                 // paying, Essential monthly; 3 facilities below
  await as((q) => q(`select public.create_facility($1, 'South', 'Australia/Sydney')`, [org]));
  await as((q) => q(`select public.create_facility($1, 'West', 'Australia/Sydney')`, [org]));
  // The owner's approved prices (30 Dec 2026): Essential $29 a month / $290 a year, Standard $49 / $490.
  await db.query(`update public.plans set monthly_cents = 2900, annual_cents = 29000 where key = 'starter'`);
  await db.query(`update public.plans set monthly_cents = 4900, annual_cents = 49000 where key = 'professional'`);
  await db.query(`update public.plan_versions set monthly_cents = 2900, annual_cents = 29000 where plan_key = 'starter' and version = 1`).catch(() => undefined);
  await db.query(`update public.org_billing set plan_version = 99 where org_id = $1`, [org]);   // no such version: the plans table price applies
});
afterAll(async () => { await db.close(); });

describe("exact monthly totals", () => {
  it("a yearly price for several facilities is divided by 12 once, for the whole amount", async () => {
    expect(await val(`select public._monthly_total_cents(49000, 'annual', 3) as v`)).toBe(12250);   // $1,470 a year = $122.50 a month
    expect(await val(`select public._monthly_total_cents(49000, 'annual', 1) as v`)).toBe(4083);
    expect(await val(`select public._monthly_total_cents(2900, 'monthly', 0) as v`)).toBe(2900);    // at least one facility
    expect(await val(`select public._monthly_total_cents(null, 'monthly', 2) as v`)).toBe(0);
  });
  it("an upgrade and the matching downgrade are the same amount, opposite signs", async () => {
    expect(await val(`select public._monthly_change_cents(2900, 'monthly', 49000, 'annual', 3) as v`)).toBe(3550);
    expect(await val(`select public._monthly_change_cents(49000, 'annual', 2900, 'monthly', 3) as v`)).toBe(-3550);
  });
  it("the preview shows the exact change (3 facilities, Essential monthly to Standard yearly: $87.00 to $122.50 a month)", async () => {
    const p = (await as((q) => q(`select public.plan_change_preview($1, 'professional', 'annual') as r`, [org])))[0]!.r as { quantity: number; monthly_change_cents: number };
    expect(p.quantity).toBe(3);
    expect(p.monthly_change_cents).toBe(3550);   // the old sum gave (4083 - 2900) * 3 = 3549
  });
  it("the recorded change is the same figure, and going back records the same amount negative", async () => {
    await providerEvent("professional", "annual");
    await providerEvent("starter", "monthly");
    const rows = (await db.query<Row>(`select old_price_cents, new_price_cents, quantity, monthly_revenue_change_cents from public.plan_changes where org_id = $1 order by created_at, id`, [org])).rows;
    expect(rows.map((r) => r.monthly_revenue_change_cents).sort()).toEqual([-3550, 3550].sort());
    expect(rows.every((r) => r.quantity === 3)).toBe(true);
  });
});
