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

const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
const pay = (id: string, kind: string, orgId: string | null, customer: string | null, amount: number, ref: string, live = false, at = "now()") =>
  service((q) => q(`select public.record_billing_payment($1, $2, $3, $4, $5, 'aud', $6, $7, ${at}) as r`, [id, kind, orgId, customer, amount, ref, live]));
const overview = (live = false) => asUser(OWNER_OP, "aal2", (q) => q(`select public.platform_revenue_overview($1) as r`, [live])).then((r) => r[0]!.r as Record<string, unknown> & { recent: Row[] });

beforeAll(async () => {
  db = await createDb();
  await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test'), ($2, 'cust@example.test')`, [OWNER_OP, CUSTOMER]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner')`, [OWNER_OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OWNER_OP]);
  org = ((await asUser(CUSTOMER, "aal1", (q) => q(`select public.create_organization_with_facility('Grand Co', 'Main', 'Australia/Sydney', 5, 'professional', 'monthly') as r`)))[0]!.r as { org_id: string }).org_id;
  await providerEvent("professional");
});
afterAll(async () => { await db.close(); });

describe("recording money events", () => {
  it("records a payment once, whatever the retries", async () => {
    expect((await pay("evt_p1", "payment", org, "cus_x", 2189, "in_001"))[0]!.r).toBe("recorded");
    expect((await pay("evt_p1", "payment", org, "cus_x", 2189, "in_001"))[0]!.r).toBe("duplicate");
    expect((await db.query(`select count(*)::int as n from public.billing_payments`)).rows[0]).toEqual({ n: 1 });
  });
  it("only records our own customers", async () => {
    expect((await pay("evt_p2", "payment", "00000000-0000-4000-8000-000000000999", null, 500, "in_002"))[0]!.r).toBe("not_ours");
    expect((await pay("evt_p3", "refund", null, "cus_stranger", 500, "ch_003"))[0]!.r).toBe("not_ours");
    expect((await db.query(`select count(*)::int as n from public.billing_payments`)).rows[0]).toEqual({ n: 1 });
  });
  it("a refund is matched through the Stripe customer and only the new part of the running total is stored", async () => {
    expect((await pay("evt_r1", "refund", null, "cus_x", 1000, "ch_100"))[0]!.r).toBe("recorded");
    expect((await pay("evt_r2", "refund", null, "cus_x", 1500, "ch_100"))[0]!.r).toBe("recorded");
    expect((await pay("evt_r3", "refund", null, "cus_x", 1000, "ch_100"))[0]!.r).toBe("no_change");   // an older total arriving late
    const rows = (await db.query(`select amount_cents, org_id from public.billing_payments where kind = 'refund' order by id`)).rows as Row[];
    expect(rows.map((r) => r.amount_cents)).toEqual([1000, 500]);
    expect(rows.every((r) => r.org_id === org)).toBe(true);
  });
  it("a failed payment is recorded and counted", async () => {
    expect((await pay("evt_f1", "failed", org, "cus_x", 2189, "in_004"))[0]!.r).toBe("recorded");
  });
  it("refuses bad input", async () => {
    await refuses(() => pay("evt_b1", "payment", org, null, -1, "in_005"), /Bad amount/);
    await refuses(() => pay("evt_b2", "gift", org, null, 5, "in_006"), /Bad kind/);
    await refuses(() => pay("evt_b3", "refund", org, null, 5, ""), /needs its charge/);
  });
  it("can never be changed or deleted, by anyone", async () => {
    await refuses(() => db.query(`update public.billing_payments set amount_cents = 1`), /append-only/);
    await refuses(() => db.query(`delete from public.billing_payments`), /append-only/);
    await refuses(() => db.query(`truncate public.billing_payments`), /append-only/);
    await refuses(() => withRole(db, "service_role", null, (tx) => tx.query(`delete from public.billing_payments`)), /permission denied/);
    await refuses(() => withRole(db, "authenticated", CUSTOMER, (tx) => tx.query(`select * from public.billing_payments`)), /permission denied/);
  });
});

describe("the revenue overview", () => {
  it("totals this month, keeps test and live apart, and shows recent entries with customer names", async () => {
    await pay("evt_live1", "payment", org, "cus_x", 99999, "in_live", true);
    const o = await overview(false);
    expect(o).toMatchObject({ livemode: false, month_collected_cents: 2189, month_refunded_cents: 1500, month_failed_count: 1, last30_collected_cents: 2189, last30_refunded_cents: 1500 });
    expect(o.recent).toHaveLength(4);
    expect(o.recent[0]).toMatchObject({ org_name: "Grand Co" });
    expect(await overview(true)).toMatchObject({ month_collected_cents: 99999, month_refunded_cents: 0 });
  });
  it("an old payment is outside this month and the last 30 days", async () => {
    await pay("evt_old", "payment", org, "cus_x", 5000, "in_old", false, "now() - interval '100 days'");
    expect(await overview(false)).toMatchObject({ month_collected_cents: 2189, last30_collected_cents: 2189 });
  });
  it("monthly recurring revenue uses the customer's own price version and their facilities, before GST", async () => {
    expect(await overview(false)).toMatchObject({ paying_customers: 1, mrr_cents: 1990 });
  });
  it("is for the platform owner only, and each look is audited", async () => {
    await refuses(() => asUser(CUSTOMER, "aal1", (q) => q(`select public.platform_revenue_overview(false)`)), /Not authorised/);
    await refuses(() => service((q) => q(`select public.platform_revenue_overview(false)`)), /permission denied/);
    expect(((await db.query(`select count(*)::int as n from public.platform_audit_log where action = 'revenue_viewed'`)).rows[0] as Row).n).toBeGreaterThan(0);
  });
});
