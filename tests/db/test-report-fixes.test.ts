/** Fixes for faults 3, 4 and 6 of the 30 Dec 2026 button-and-sync test (fault 2 is covered in fault-safety.test.ts). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); });
afterAll(async () => { await db.close(); });

type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const as = <T,>(user: string, fn: (q: Q) => Promise<T>) => withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const svc = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const event = (org: string, id: string, status: string, at: string) =>
  svc((q) => q(`select public.apply_billing_event($1, 'customer.subscription.updated', $2::uuid, 'starter', $3, 'monthly', 'cus_' || $2::text, 'sub_' || $2::text, null, $4::timestamptz, null) as r`, [id, org, status, at]));

describe("Shared tablets page (fault 3)", () => {
  it("a manager can read which dock a tablet belongs to, for their own facility only", async () => {
    await db.query(`insert into public.kiosks (org_id, facility_id, name) values ($1, $2, 'Ward tablet')`, [f.a.orgId, f.a.facilityId]);
    const rows = await as(f.a.userId, (q) => q(`select id, name, dock_id from public.kiosks where facility_id = $1`, [f.a.facilityId]));
    expect(rows.map((r) => r.name)).toContain("Ward tablet");
    expect(await as(f.b.userId, (q) => q(`select id from public.kiosks where facility_id = $1`, [f.a.facilityId]))).toEqual([]);
    await expect(as(f.a.userId, (q) => q(`select token_hash from public.kiosks`))).rejects.toThrow(/permission denied/);   // secrets stay hidden
  });
});

describe("a cancellation scheduled in the billing portal (fault 4)", () => {
  it("is recorded for the current subscription, shown on the summary, and cleared when taken back", async () => {
    const org = f.a.orgId;
    await event(org, "evt_c1", "active", "2026-12-30T01:00:00Z");
    const end = "2027-01-30T01:00:00.000Z";
    expect((await svc((q) => q(`select public.record_billing_cancel_at($1::uuid, 'sub_' || $1::text, $2::timestamptz, '2026-12-30T01:00:00Z') as r`, [org, end])))[0]!.r).toBe("recorded");
    const summary = (await as(f.a.userId, (q) => q(`select public.get_billing_summary($1) as s`, [org])))[0]!.s as { cancel_at: string | null };
    expect(new Date(summary.cancel_at!).toISOString()).toBe(end);
    // An older event delivered late never brings back or removes a date; another subscription is ignored.
    expect((await svc((q) => q(`select public.record_billing_cancel_at($1::uuid, 'sub_' || $1::text, null, '2026-12-29T01:00:00Z') as r`, [org])))[0]!.r).toBe("stale");
    expect((await svc((q) => q(`select public.record_billing_cancel_at($1::uuid, 'sub_other', null, '2026-12-31T01:00:00Z') as r`, [org])))[0]!.r).toBe("ignored");
    await event(org, "evt_c2", "active", "2026-12-31T01:00:00Z");
    expect((await svc((q) => q(`select public.record_billing_cancel_at($1::uuid, 'sub_' || $1::text, null, '2026-12-31T01:00:00Z') as r`, [org])))[0]!.r).toBe("recorded");
    expect(((await as(f.a.userId, (q) => q(`select public.get_billing_summary($1) as s`, [org])))[0]!.s as { cancel_at: unknown }).cancel_at).toBeNull();
  });
  it("cannot be called by visitors or managers", async () => {
    await expect(as(f.a.userId, (q) => q(`select public.record_billing_cancel_at($1, 'x', null, now())`, [f.a.orgId]))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.record_billing_cancel_at($1, 'x', null, now())`, [f.a.orgId]))).rejects.toThrow(/permission denied/);
  });
});

describe("after a subscription ends (fault 6)", () => {
  it("the payment page says it ended, not 'waiting for your payment', even within two hours of a checkout", async () => {
    const org = f.b.orgId;
    await event(org, "evt_b1", "active", new Date(Date.now() - 60_000).toISOString());
    await svc((q) => q(`select public.record_billing_checkout($1, 'cs_test_b', 'starter', 'monthly', $2)`, [org, f.b.userId]));
    await new Promise((r) => setTimeout(r, 20));
    await event(org, "evt_b2", "cancelled", new Date(Date.now() + 1000).toISOString());
    const s = (await as(f.b.userId, (q) => q(`select public.get_activation_status($1) as s`, [org])))[0]!.s as { state: string };
    expect(s.state).toBe("cancelled");
  });
});
