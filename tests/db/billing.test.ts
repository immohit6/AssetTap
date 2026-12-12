import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, randomHash, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
const T0 = "2026-12-01T00:00:00Z";
const day = (n: number) => new Date(Date.parse(T0) + n * 86_400_000).toISOString();

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`insert into public.plans (key, name, max_facilities, max_assets, max_staff, max_kiosks) values ('tiny', 'Tiny', 2, 4, 4, 1)`);
});
afterAll(async () => { await db.close(); });

const setBilling = (org: Org, plan: string, status: string, at: string, id: string, type = "customer.subscription.updated") =>
  db.query<{ r: string }>(`select public.apply_billing_event($1, $2, $3::uuid, $4, $5, 'monthly', 'cus_x' || $3::text, 'sub_x' || $3::text, null, $6::timestamptz) as r`, [id, type, org.orgId, plan, status, at]).then((x) => x.rows[0]!.r);
const addAsset = (org: Org, name: string) =>
  db.query(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, public._new_short_code($2), public._new_qr_token())`, [org.orgId, org.facilityId, name]);
let n = 0;
const addStaff = (org: Org, name: string) => asOwner(org, (q) => q(`select public.create_staff($1, $2, $3, $4)`, [org.facilityId, name, `bill-${++n}`, randomHash()]));
const asOwner = <T,>(org: Org, fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", org.userId, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));

describe("organisations with no billing row (the pilot)", () => {
  it("have no limits at all", async () => {
    for (let i = 0; i < 12; i++) await addAsset(b, `Pilot item ${i}`);
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.assets where org_id = $1`, [b.orgId])).rows[0]!.n)).toBeGreaterThan(10);
  });
});

describe("plan limits stop growth, with a plain message", () => {
  it("blocks assets, staff, facilities and tablets at the limit", async () => {
    expect(await setBilling(a, "tiny", "active", day(0), "evt_1")).toBe("applied");
    // org A has 3 assets and 3 staff, 1 facility; limits 4 / 4 / 2 / 1
    await addAsset(a, "Fourth item");
    await expect(addAsset(a, "Fifth item")).rejects.toThrow(/Tiny plan allows up to 4 active items/);
    await addStaff(a, "Fourth person");
    await expect(addStaff(a, "Fifth person")).rejects.toThrow(/up to 4 staff/);
    await asOwner(a, (q) => q(`select public.create_facility($1, 'Second', 'Australia/Perth')`, [a.orgId]));
    await expect(asOwner(a, (q) => q(`select public.create_facility($1, 'Third', 'Australia/Perth')`, [a.orgId]))).rejects.toThrow(/up to 2 facilities/);
  });
  it("retired items and inactive staff do not count towards the limit", async () => {
    await db.query(`update public.assets set status = 'retired' where org_id = $1 and name = 'Fourth item'`, [a.orgId]);
    await addAsset(a, "Replacement item");
    await db.query(`update public.staff set active = false where org_id = $1 and display_name = 'Fourth person'`, [a.orgId]);
    await addStaff(a, "Replacement person");
  });
  it("does not touch another organisation", async () => {
    await addAsset(b, "Still fine");
  });
});

describe("when the subscription has ended or the account is suspended (owner decision D-095): collecting stops at once, returns keep working for 7 days, then stop", () => {
  const events = async () => Number((await db.query<{ n: string }>(`select count(*) n from public.asset_events where org_id = $1`, [a.orgId])).rows[0]!.n);
  it("collecting is refused at once; returning works during the 7 days and tells staff how long is left; after 7 days returns stop; a new plan restores everything", async () => {
    const s = a.staff[0]!; const asset = a.assets[0]!;
    expect((await act(db, { action: "collect", pin: s.pin, facilityId: a.facilityId, qr: asset.qr })).ok).toBe(true);   // active: works
    await setBilling(a, "tiny", "cancelled", day(1), "evt_cancel");
    expect(await act(db, { action: "collect", pin: s.pin, facilityId: a.facilityId, qr: a.assets[1]!.qr })).toMatchObject({ ok: false, code: "subscription_ended" });
    const back = await act(db, { action: "return", pin: s.pin, facilityId: a.facilityId, qr: asset.qr });
    expect(back.ok).toBe(true);                                  // wind-down: the item can come back
    expect(String((back as { notice?: string }).notice)).toMatch(/Returns will stop working in 7 days/);
    expect((await act(db, { action: "collect", pin: s.pin, facilityId: a.facilityId, qr: asset.qr })).ok).toBe(false);
    // a different item went out before the end: make one so we can test the stop after 7 days
    await setBilling(a, "tiny", "active", day(1.5), "evt_back1");
    expect((await act(db, { action: "collect", pin: s.pin, facilityId: a.facilityId, qr: asset.qr })).ok).toBe(true);
    await setBilling(a, "tiny", "suspended", day(2), "evt_susp");
    await db.query(`update public.org_billing set ended_at = now() - interval '8 days' where org_id = $1`, [a.orgId]);
    const before = await events();
    expect(await act(db, { action: "return", pin: s.pin, facilityId: a.facilityId, qr: asset.qr })).toMatchObject({ ok: false, code: "subscription_ended" });
    expect(await events()).toBe(before);                         // nothing written; the item is still recorded as out
    await db.query(`update public.org_billing set suspended_at = null where org_id = $1`, [a.orgId]);   // only an operator can lift a suspension
    await setBilling(a, "tiny", "active", day(2.5), "evt_back");
    expect((await db.query(`select ended_at from public.org_billing where org_id = $1`, [a.orgId])).rows[0]).toEqual({ ended_at: null });   // the clock is cleared
    expect((await act(db, { action: "return", pin: s.pin, facilityId: a.facilityId, qr: asset.qr })).ok).toBe(true);
  });
  it("a payment that is only late (past due) does not stop collecting or returning", async () => {
    const s = a.staff[0]!; const asset = a.assets[0]!;
    await setBilling(a, "tiny", "past_due", day(2.6), "evt_late");
    await db.query(`update public.org_billing set past_due_since = now() - interval '30 days' where org_id = $1`, [a.orgId]);
    const out = await act(db, { action: "collect", pin: s.pin, facilityId: a.facilityId, qr: asset.qr });
    expect(out.ok).toBe(true);
    expect((await act(db, { action: "return", pin: s.pin, facilityId: a.facilityId, qr: asset.qr })).ok).toBe(true);
    await setBilling(a, "tiny", "active", day(2.7), "evt_paid_late");
  });
  it("and growth is refused in those states", async () => {
    await setBilling(a, "tiny", "suspended", day(2.8), "evt_susp2");
    await expect(addAsset(a, "Blocked")).rejects.toThrow(/suspended/);
    await setBilling(a, "tiny", "cancelled", day(3), "evt_cancel2");
    await expect(addAsset(a, "Blocked")).rejects.toThrow(/suspended/);   // a later billing event never lifts a suspension
    await db.query(`update public.org_billing set suspended_at = null where org_id = $1`, [a.orgId]);   // only an operator can (platform_set_suspension)
    await expect(addAsset(a, "Blocked")).rejects.toThrow(/subscription has ended/);
    await expect(addStaff(a, "Blocked")).rejects.toThrow(/can't be collected/);
  });
});

describe("failed payments get a grace period", () => {
  it("keeps growth open for 7 days, then restricts it; paying again reopens it", async () => {
    await setBilling(a, "professional", "past_due", day(4), "evt_pd1");
    await db.query(`update public.org_billing set past_due_since = now() - interval '3 days' where org_id = $1`, [a.orgId]);
    await addAsset(a, "Within grace");
    const before = (await db.query<{ s: Date }>(`select past_due_since s from public.org_billing where org_id = $1`, [a.orgId])).rows[0]!.s;
    // a second failure notice does not restart the clock
    await setBilling(a, "professional", "past_due", day(5), "evt_pd2");
    const since = (await db.query<{ s: Date }>(`select past_due_since s from public.org_billing where org_id = $1`, [a.orgId])).rows[0]!.s;
    expect(since.getTime()).toBe(before.getTime());
    await db.query(`update public.org_billing set past_due_since = now() - interval '8 days' where org_id = $1`, [a.orgId]);
    await expect(addAsset(a, "After grace")).rejects.toThrow(/last payment has not gone through/);
    await setBilling(a, "professional", "active", day(6), "evt_paid");
    await addAsset(a, "After paying");
  });
});

describe("provider events are safe to replay and to receive out of order", () => {
  it("ignores a repeat of the same event id", async () => {
    expect(await setBilling(a, "business", "active", day(40), "evt_dup")).toBe("applied");
    expect(await setBilling(a, "starter", "cancelled", day(41), "evt_dup")).toBe("duplicate");
    expect((await db.query<{ plan_key: string }>(`select plan_key from public.org_billing where org_id = $1`, [a.orgId])).rows[0]!.plan_key).toBe("business");
  });
  it("does not let an older event overwrite newer state", async () => {
    expect(await setBilling(a, "starter", "cancelled", day(10), "evt_old")).toBe("ignored_old");
    expect((await db.query<{ plan_key: string; status: string }>(`select plan_key, status from public.org_billing where org_id = $1`, [a.orgId])).rows[0]).toEqual({ plan_key: "business", status: "active" });
  });
  it("records an event for an unknown organisation without creating anything", async () => {
    const r = await db.query<{ r: string }>(`select public.apply_billing_event('evt_unknown', 'x', '99999999-0000-4000-8000-000000000000'::uuid, 'starter', 'active', null, null, null, null, $1::timestamptz) as r`, [day(50)]);
    expect(r.rows[0]!.r).toBe("ignored_unknown_org");
  });
  it("rejects an unknown plan or status", async () => {
    await expect(setBilling(a, "nope", "active", day(60), "evt_badplan")).rejects.toThrow(/Unknown plan/);
    await expect(setBilling(a, "starter", "weird", day(60), "evt_badstatus")).rejects.toThrow(/Bad status/);
  });
});

describe("who can see and change billing", () => {
  it("the event ledger cannot be changed or emptied", async () => {
    await expect(db.query(`delete from public.billing_events`)).rejects.toThrow(/append-only/);
    await expect(db.query(`update public.billing_events set type = 'x'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.billing_events`)).rejects.toThrow(/append-only/);
  });
  it("only the owner role can read the summary; it shows usage against limits", async () => {
    const s = (await asOwner(a, (q) => q(`select public.get_billing_summary($1) as s`, [a.orgId])))[0]!.s as { plan_key: string; status: string; usage: { assets: number }; limits: { assets: number } };
    expect(s.plan_key).toBe("business"); expect(s.status).toBe("active"); expect(s.usage.assets).toBeGreaterThan(0); expect(s.limits.assets).toBe(100);
  });
  it("another organisation's owner cannot read it, nor can anyone write through the API", async () => {
    await expect(asOwner(b, (q) => q(`select public.get_billing_summary($1)`, [a.orgId]))).rejects.toThrow(/Not authorised/);
    await expect(asOwner(a, (q) => q(`update public.org_billing set plan_key = 'pilot'`))).rejects.toThrow();
    await expect(asOwner(a, (q) => q(`select public.apply_billing_event('e', 't', $1::uuid, 'pilot', 'active', null, null, null, null, now())`, [a.orgId]))).rejects.toThrow();
    expect((await asOwner(b, (q) => q(`select org_id from public.org_billing`))).every((r) => r.org_id === b.orgId)).toBe(true);
    await expect(asOwner(a, (q) => q(`select * from public.billing_events`))).rejects.toThrow(/permission denied/);
  });
  it("a manager can ask only whether growth is restricted", async () => {
    await setBilling(a, "business", "suspended", day(70), "evt_s2");
    const r = (await asOwner(a, (q) => q(`select public.growth_block_reason($1) as r`, [a.orgId])))[0]!.r;
    expect(String(r)).toMatch(/suspended/);
    await expect(asOwner(b, (q) => q(`select public.growth_block_reason($1)`, [a.orgId]))).rejects.toThrow(/Not authorised/);
  });
});
