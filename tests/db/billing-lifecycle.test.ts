/**
 * Billing lifecycle matrix (Stage 3, migration 20270110000200): what every billing state means for "new things" versus "returns",
 * and the owner's read-only billing snapshot. Mock data only: no Stripe is involved.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000d1";
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const asUser = <T,>(user: string, claims: Record<string, unknown>, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, ...claims })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
const reason = async () => (await db.query<{ r: string | null }>(`select public._billing_block_reason($1) as r`, [f.a.orgId])).rows[0]!.r;
const set = (cols: string) => db.query(`insert into public.org_billing (org_id, plan_key, status) values ($1, 'starter', 'active') on conflict (org_id) do update set ${cols}`, [f.a.orgId]);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test')`, [OP]);
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
});
afterAll(async () => { await db.close(); });

describe("what each billing state allows (new additions)", () => {
  it("active and recently past due: nothing blocked", async () => {
    await set(`status = 'active', suspended_at = null, past_due_since = null`);
    expect(await reason()).toBeNull();
    await set(`status = 'past_due', past_due_since = now() - interval '1 day'`);
    expect(await reason()).toBeNull();
  });
  it("past due beyond the grace period, cancelled, suspended: new things blocked, and the message says returns still work (except suspended)", async () => {
    await set(`status = 'past_due', past_due_since = now() - interval '60 days'`);
    expect(await reason()).toMatch(/Collecting and returning equipment still works/);
    await set(`status = 'cancelled', past_due_since = null`);
    expect(await reason()).toMatch(/subscription has ended/);
    await set(`status = 'active', suspended_at = now()`);
    expect(await reason()).toMatch(/suspended/);
  });
  it("an expired legacy trial blocks new things", async () => {
    await set(`status = 'trialing', suspended_at = null, trial_ends_at = now() - interval '1 day'`);
    expect(await reason()).toMatch(/trial has ended/);
  });
  it("no billing record at all (pilot): nothing blocked", async () => {
    expect((await db.query<{ r: string | null }>(`select public._billing_block_reason($1) as r`, [f.b.orgId])).rows[0]!.r).toBeNull();
  });
});

describe("billing snapshot for the owner", () => {
  it("lists organisations with a billing record and the effect of their state; only the owner may read it", async () => {
    await set(`status = 'cancelled', suspended_at = null, trial_ends_at = null`);
    const snap = (await asUser(OP, fresh, (q) => q(`select public.platform_billing_snapshot() as s`)))[0]!.s as { rows: Record<string, unknown>[]; grace_days: number };
    expect(snap.grace_days).toBeGreaterThan(0);
    const row = snap.rows.find((r) => r.org_id === f.a.orgId)!;
    expect(row).toMatchObject({ status: "cancelled", suspended: false });
    expect(String(row.block_reason)).toMatch(/ended/);
    await expect(asUser(f.a.userId, { aal: "aal1" }, (q) => q(`select public.platform_billing_snapshot()`))).rejects.toThrow(/Not authorised/);
  });
  it("contains no card or personal data columns", async () => {
    const snap = JSON.stringify((await asUser(OP, fresh, (q) => q(`select public.platform_billing_snapshot() as s`)))[0]!.s);
    expect(snap).not.toMatch(/card|email|phone|employee/i);
  });
});
