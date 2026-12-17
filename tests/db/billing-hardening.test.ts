/** Migration 20270117000100 (audit findings 5, 6, 9, 10): billing locks, in-transaction version stamping, same-second ordering, outcome lookup. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
const CUSTOMER = "dddddddd-0000-4000-8000-0000000000b2";
const OTHER = "dddddddd-0000-4000-8000-0000000000b3";
const asUser = <T,>(user: string, fn: (q: (s: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: "aal1" })]);
    return fn(async (s, p) => (await tx.query(s, p)).rows as Row[]);
  });
const service = <T,>(fn: (q: (s: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Row[]));
let orgA = "";
let orgB = "";
const mkOrg = async (user: string, name: string) =>
  ((await asUser(user, (q) => q(`select public.create_organization_with_facility($1, 'Main', 'Australia/Sydney', 5, 'professional', 'monthly') as r`, [name])))[0]!.r as { org_id: string }).org_id;
const event = (id: string, org: string, plan: string, status: string, sub: string, at: string, price: string | null = null) =>
  service((q) => q(`select public.apply_billing_event($1, 'customer.subscription.updated', $2::uuid, $3, $4, 'monthly', 'cus_' || $2::text, $5, null, $6::timestamptz, $7) as r`, [id, org, plan, status, sub, at, price])).then((r) => r[0]!.r as string);
const billing = async (org: string) => (await db.query(`select status, plan_version, stripe_subscription_id from public.org_billing where org_id = $1`, [org])).rows[0] as Row;

beforeAll(async () => {
  db = await createDb();
  await db.query(`insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')`, [CUSTOMER, OTHER]);
  orgA = await mkOrg(CUSTOMER, "Lock Co A");
  orgB = await mkOrg(OTHER, "Lock Co B");
  await db.query(`insert into public.stripe_prices (stripe_price_id, plan_key, version, kind, interval, amount_cents, livemode) values ('price_prof_v1_m', 'professional', 1, 'recurring', 'monthly', 1990, false)`);
});
afterAll(async () => { await db.close(); });

describe("billing lock (findings 5 and 6)", () => {
  it("only one caller can hold a customer's lock; a different customer is unaffected", async () => {
    const t1 = (await service((q) => q(`select public.billing_lock_acquire($1::uuid, 60) as t`, [orgA])))[0]!.t;
    expect(t1).toBeTruthy();
    expect((await service((q) => q(`select public.billing_lock_acquire($1::uuid, 60) as t`, [orgA])))[0]!.t).toBeNull();
    expect((await service((q) => q(`select public.billing_lock_acquire($1::uuid, 60) as t`, [orgB])))[0]!.t).toBeTruthy();
    // a wrong token cannot release it; the right one can
    await service((q) => q(`select public.billing_lock_release($1::uuid, gen_random_uuid())`, [orgA]));
    expect((await service((q) => q(`select public.billing_lock_acquire($1::uuid, 60) as t`, [orgA])))[0]!.t).toBeNull();
    await service((q) => q(`select public.billing_lock_release($1::uuid, $2::uuid)`, [orgA, t1]));
    expect((await service((q) => q(`select public.billing_lock_acquire($1::uuid, 60) as t`, [orgA])))[0]!.t).toBeTruthy();
  });
  it("an abandoned lock expires by itself", async () => {
    await db.query(`update public.billing_locks set until = now() - interval '1 second' where org_id = $1`, [orgA]);
    expect((await service((q) => q(`select public.billing_lock_acquire($1::uuid, 60) as t`, [orgA])))[0]!.t).toBeTruthy();
  });
  it("an unknown customer cannot be locked, and the lock times are bounded", async () => {
    await expect(service((q) => q(`select public.billing_lock_acquire(gen_random_uuid(), 60)`))).rejects.toThrow();
    await expect(service((q) => q(`select public.billing_lock_acquire($1::uuid, 5000)`, [orgA]))).rejects.toThrow(/Bad lock/);
  });
  it("no app role can touch the lock", async () => {
    await expect(asUser(CUSTOMER, (q) => q(`select public.billing_lock_acquire($1::uuid, 60)`, [orgA]))).rejects.toThrow();
    await expect(asUser(CUSTOMER, (q) => q(`select * from public.billing_locks`))).rejects.toThrow();
  });
});

describe("version stamping is part of the same transaction (finding 9)", () => {
  it("stamps the price version when the event is applied", async () => {
    expect(await event("evt_h1", orgA, "professional", "active", "sub_a", "2026-12-01T00:00:00Z", "price_prof_v1_m")).toBe("applied");
    expect((await billing(orgA)).plan_version).toBe(1);
  });
  it("a replay of the same event returns duplicate and changes nothing", async () => {
    expect(await event("evt_h1", orgA, "professional", "active", "sub_a", "2026-12-01T00:00:00Z", "price_prof_v1_m")).toBe("duplicate");
  });
  it("an event that names a price we did not create applies the plan but stamps nothing", async () => {
    expect(await event("evt_h2", orgB, "professional", "active", "sub_b", "2026-12-01T00:00:00Z", "price_not_ours_zz")).toBe("applied");
    expect((await billing(orgB)).plan_version).toBeNull();
  });
  it("the old ten-argument call still works", async () => {
    const r = await service((q) => q(`select public.apply_billing_event('evt_h3', 't', $1::uuid, 'professional', 'active', 'monthly', 'cus_x', 'sub_a', null, '2026-12-02T00:00:00Z'::timestamptz) as r`, [orgA]));
    expect(r[0]!.r).toBe("applied");
  });
});

describe("event ordering (finding 10)", () => {
  it("an older event is ignored", async () => {
    expect(await event("evt_o1", orgA, "professional", "past_due", "sub_a", "2026-11-01T00:00:00Z")).toBe("ignored_old");
  });
  it("an 'active' event stamped the same second as the cancellation cannot bring the subscription back", async () => {
    expect(await event("evt_o2", orgA, "professional", "cancelled", "sub_a", "2026-12-05T10:00:00Z")).toBe("applied");
    expect(await event("evt_o3", orgA, "professional", "active", "sub_a", "2026-12-05T10:00:00Z")).toBe("ignored_old");
    expect((await billing(orgA)).status).toBe("cancelled");
  });
  it("a genuinely later subscription after a cancellation is still accepted", async () => {
    expect(await event("evt_o4", orgA, "professional", "active", "sub_new", "2026-12-06T10:00:00Z")).toBe("applied");
    expect((await billing(orgA)).stripe_subscription_id).toBe("sub_new");
  });
  it("a second paid subscription is recorded as a duplicate, and its stored outcome can be read back for a retry", async () => {
    expect(await event("evt_o5", orgA, "professional", "active", "sub_extra", "2026-12-07T10:00:00Z")).toBe("duplicate_subscription");
    expect((await service((q) => q(`select public.billing_event_outcome('evt_o5') as r`)))[0]!.r).toBe("duplicate_subscription");
    expect((await billing(orgA)).stripe_subscription_id).toBe("sub_new");
    expect((await service((q) => q(`select public.billing_event_outcome('evt_nothing') as r`)))[0]!.r).toBeNull();
  });
});
