/** Migration 20270117000700: the 7 day wind-down and the manager-facing status (D-095). Two unrelated organisations. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b; });
afterAll(async () => { await db.close(); });

const status = (org: Org, who: Org = org) => withRole(db, "authenticated", who.userId, async (tx) => ((await tx.query(`select public.billing_wind_down($1) as r`, [org.orgId])).rows[0] as { r: unknown }).r as { state: string; days_left?: number; suspended?: boolean; returns_until?: string });
const end = (org: Org, how: "cancelled" | "suspended") => db.query(`update public.org_billing set status = $2, ended_at = null where org_id = $1`, [org.orgId, how]);
const age = (org: Org, days: number) => db.query(`update public.org_billing set ended_at = now() - make_interval(hours => $2) where org_id = $1`, [org.orgId, Math.round(days * 24)]);

describe("wind-down", () => {
  it("reports no wind-down for an active organisation", async () => {
    await db.query(`update public.org_billing set status = 'active' where org_id = $1`, [a.orgId]);
    expect(await status(a)).toEqual({ state: "none" });
  });
  it("starts the clock when the subscription ends, counts down, then reports stopped", async () => {
    await end(a, "cancelled");
    const s0 = await status(a);
    expect(s0).toMatchObject({ state: "winding_down", days_left: 7, suspended: false });
    await age(a, 5);
    expect(await status(a)).toMatchObject({ state: "winding_down", days_left: 2 });
    await age(a, 6.5);
    expect(await status(a)).toMatchObject({ state: "winding_down", days_left: 1 });
    await age(a, 7.1);
    expect(await status(a)).toMatchObject({ state: "stopped", days_left: 0 });
  });
  it("a suspension counts the same way", async () => {
    await db.query(`update public.org_billing set status = 'active', suspended_at = null where org_id = $1`, [a.orgId]);
    await db.query(`update public.org_billing set suspended_at = now() where org_id = $1`, [a.orgId]);
    expect(await status(a)).toMatchObject({ state: "winding_down", suspended: true });
  });
  it("becoming active again clears the clock", async () => {
    await db.query(`update public.org_billing set suspended_at = null, status = 'active' where org_id = $1`, [a.orgId]);
    expect((await db.query(`select ended_at from public.org_billing where org_id = $1`, [a.orgId])).rows[0]).toEqual({ ended_at: null });
    expect(await status(a)).toEqual({ state: "none" });
  });
  it("the other organisation is unaffected, and nobody can read another organisation's status", async () => {
    await end(a, "cancelled");
    expect(await status(b)).toEqual({ state: "none" });
    expect((await act(db, { action: "collect", pin: b.staff[0]!.pin, facilityId: b.facilityId, qr: b.assets[0]!.qr })).ok).toBe(true);
    await expect(status(a, b)).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.billing_wind_down($1)`, [a.orgId]))).rejects.toThrow(/permission denied/);
  });
  it("the other organisation's staff can still collect and return while this one is stopped", async () => {
    await age(a, 8);
    expect((await act(db, { action: "return", pin: b.staff[0]!.pin, facilityId: b.facilityId, qr: b.assets[0]!.qr })).ok).toBe(true);
    expect(await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: a.assets[0]!.qr })).toMatchObject({ ok: false, code: "subscription_ended" });
  });
});
