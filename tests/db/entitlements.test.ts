import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000c1";
const NOT_OP = "dddddddd-0000-4000-8000-0000000000c2";
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const as = <T,>(user: string, aal: "aal1" | "aal2", fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const op = <T,>(fn: (q: Q) => Promise<T>) => as(OP, "aal2", fn);
const owner = <T,>(fn: (q: Q) => Promise<T>) => as(f.a.userId, "aal1", fn);
const setPlan = (facility: string, plan: string) => op((q) => q(`select public.platform_set_facility_plan($1, $2, 'monthly')`, [facility, plan]));
const addAsset = (facility: string, name: string, org = f.a.orgId) =>
  db.query(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, public._new_short_code($2), public._new_qr_token())`, [org, facility, name]);
const activeAssets = async (facility: string) => Number((await db.query<{ n: string }>(`select count(*) n from public.assets where facility_id = $1 and status <> 'retired'`, [facility])).rows[0]!.n);
const fill = async (facility: string, to: number) => { let n = await activeAssets(facility); while (n < to) await addAsset(facility, `Fill ${facility.slice(0, 4)} ${n++}`); };
let second = "";

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const [i, id] of [OP, NOT_OP].entries()) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `u${i}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
  second = (await owner((q) => q(`select public.create_facility($1, 'Second wing', 'Australia/Perth') as id`, [f.a.orgId])))[0]!.id as string;
});
afterAll(async () => { await db.close(); });

describe("the plan catalogue", () => {
  it("publishes Essential, Standard and Plus in integer cents, ex GST, with unlimited staff and no internal plans", async () => {
    const c = (await db.query<{ r: { trial_days: number; grace_days: number; plans: Record<string, unknown>[] } }>(`select public.get_plan_catalogue() as r`)).rows[0]!.r;
    expect(c.trial_days).toBe(0);   // no free trials (D-051); the stale 30 was zeroed in the pricing migration
    expect(c.grace_days).toBe(7);
    expect(c.plans.map((p) => [p.name, p.monthly_cents, p.annual_cents, p.active_assets_per_facility, p.staff, p.tax_treatment])).toEqual([
      ["Essential", 990, 9900, 10, "unlimited", "exclusive"],
      ["Standard", 1990, 19900, 30, "unlimited", "exclusive"],
      ["Plus", 3990, 39900, 100, "unlimited", "exclusive"],
    ]);
    const feats = (key: string) => (c.plans.find((p) => p.key === key)!.features as { key: string }[]).map((x) => x.key);
    expect(feats("starter")).not.toContain("bulk_import");
    expect(feats("professional")).toContain("bulk_qr_print");
    expect(feats("professional")).not.toContain("nfc_signin");
    expect(feats("business")).toContain("nfc_signin");
  });
  it("is readable by the server (never directly by anonymous callers), and the price history is append-only", async () => {
    await withRole(db, "service_role", null, async (tx) => { await tx.query(`select public.get_plan_catalogue()`); });
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.get_plan_catalogue()`))).rejects.toThrow(/permission denied/i);
    await expect(db.query(`update public.plan_price_history set monthly_cents = 1`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.plan_price_history`)).rejects.toThrow(/append-only/);
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select * from public.plan_price_history`))).rejects.toThrow(/permission denied/i);
  });
  it("shows the roadmap feature as not enabled", async () => {
    const c = (await db.query<{ r: { plans: { key: string; features: { key: string; release_status: string }[] }[] } }>(`select public.get_plan_catalogue() as r`)).rows[0]!.r;
    expect(c.plans.find((p) => p.key === "business")!.features.find((x) => x.key === "advanced_analytics")!.release_status).toBe("roadmap");
  });
});

describe("each facility has its own asset limit", () => {
  it("rejects the eleventh active item on Essential with a structured error, and pools nothing between facilities", async () => {
    await setPlan(f.a.facilityId, "starter");
    await setPlan(second, "professional");
    await fill(f.a.facilityId, 10);
    const err = await addAsset(f.a.facilityId, "Eleventh").then(() => null, (e: { message: string; detail?: string; hint?: string }) => e);
    expect(err?.message).toMatch(/Essential plan allows up to 10 active items/);
    expect(JSON.parse(err!.detail!)).toEqual({ code: "RESOURCE_LIMIT_REACHED", resource: "assets", current: 10, allowed: 10, plan: "starter", upgrade_to: ["professional", "business"] });
    expect(err?.hint).toBe("upgrade_required");
    await fill(second, 12);          // the Standard facility has its own 30
    await expect(addAsset(f.a.facilityId, "Still no")).rejects.toThrow(/up to 10/);
  });
  it("counts retired items as free, and refuses to bring one back over the limit", async () => {
    const { rows } = await db.query<{ id: string }>(`select id from public.assets where facility_id = $1 order by created_at limit 1`, [f.a.facilityId]);
    await db.query(`update public.assets set status = 'retired' where id = $1`, [rows[0]!.id]);
    await addAsset(f.a.facilityId, "Replacement");
    await expect(db.query(`update public.assets set status = 'available' where id = $1`, [rows[0]!.id])).rejects.toThrow(/up to 10/);
    await db.query(`update public.assets set status = 'retired' where id = (select id from public.assets where name = 'Replacement')`);
    await db.query(`update public.assets set status = 'available' where id = $1`, [rows[0]!.id]);   // room again
  });
  it("counts a move into a full facility as growth", async () => {
    const { rows } = await db.query<{ id: string }>(`select id from public.assets where facility_id = $1 and status <> 'retired' limit 1`, [second]);
    await expect(db.query(`update public.assets set facility_id = $1 where id = $2`, [f.a.facilityId, rows[0]!.id])).rejects.toThrow(/up to 10/);
  });
  it("does not limit staff on a paid plan", async () => {
    for (let i = 0; i < 4; i++) {
      await owner((q) => q(`select public.create_staff($1, $2, $3, $4)`, [f.a.facilityId, `Extra ${i}`, `ent-${i}`, "0".repeat(63) + i]));
    }
    expect(Number((await db.query<{ n: string }>(`select count(*) n from public.staff where org_id = $1 and active`, [f.a.orgId])).rows[0]!.n)).toBeGreaterThan(5);
  });
  it("still lets staff collect and return with the facility at its limit", async () => {
    const s = f.a.staff[0]!; const asset = f.a.assets[0]!;
    const out = await act(db, { action: "collect", pin: s.pin, facilityId: f.a.facilityId, qr: asset.qr });
    expect(out.ok).toBe(true);
    expect((await act(db, { action: "return", pin: s.pin, facilityId: f.a.facilityId, qr: asset.qr })).ok).toBe(true);
  });
});

describe("owner-approved extras", () => {
  it("extra assets raise one facility's limit until they expire or are ended, with a reason and an audit entry", async () => {
    await fill(f.a.facilityId, 10);
    await expect(addAsset(f.a.facilityId, "Over")).rejects.toThrow(/up to 10/);
    const id = (await op((q) => q(`select public.platform_add_grant($1, 'extra_assets', null, 5, 'Trial extension agreed with the manager', now() + interval '30 days') as id`, [f.a.facilityId])))[0]!.id as string;
    await addAsset(f.a.facilityId, "Extra 1");
    await fill(f.a.facilityId, 15);
    await expect(addAsset(f.a.facilityId, "Over again")).rejects.toThrow(/up to 15/);
    await expect(addAsset(second, "Other facility unaffected")).resolves.toBeDefined();
    await op((q) => q(`select public.platform_end_grant($1)`, [id]));
    await expect(addAsset(f.a.facilityId, "Back to ten")).rejects.toThrow(/up to 10/);
    const log = (await db.query<{ action: string }>(`select action from public.platform_audit_log where action in ('grant_added','grant_ended','facility_plan_set') order by id`)).rows.map((r) => r.action);
    expect(log).toEqual(expect.arrayContaining(["facility_plan_set", "grant_added", "grant_ended"]));
  });
  it("an expired grant gives nothing", async () => {
    await db.query(`insert into public.entitlement_grants (org_id, facility_id, kind, amount, reason, granted_by, created_at, expires_at)
      values ($1, $2, 'extra_assets', 50, 'Old grant', $3, now() - interval '10 days', now() - interval '1 day')`, [f.a.orgId, f.a.facilityId, OP]);
    await expect(addAsset(f.a.facilityId, "Still no")).rejects.toThrow(/up to 10/);
  });
  it("grants cannot be edited or deleted, need a reason and a near end date, and only apply to enabled features", async () => {
    await expect(db.query(`update public.entitlement_grants set amount = 999`)).rejects.toThrow(/can only be ended/);
    await expect(db.query(`delete from public.entitlement_grants`)).rejects.toThrow(/cannot be deleted/);
    await expect(op((q) => q(`select public.platform_add_grant($1, 'extra_assets', null, 5, 'no', now() + interval '1 day')`, [f.a.facilityId]))).rejects.toThrow(/check/i);
    await expect(op((q) => q(`select public.platform_add_grant($1, 'extra_assets', null, 5, 'Reasonable reason', now() + interval '800 days')`, [f.a.facilityId]))).rejects.toThrow(/400 days/);
    await expect(op((q) => q(`select public.platform_add_grant($1, 'feature', 'advanced_analytics', null, 'Reasonable reason', now() + interval '10 days')`, [f.a.facilityId]))).rejects.toThrow(/not available to grant/);
  });
  it("only a verified platform operator can set plans or grants", async () => {
    await expect(as(NOT_OP, "aal2", (q) => q(`select public.platform_set_facility_plan($1, 'business', 'monthly')`, [f.a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(as(OP, "aal1", (q) => q(`select public.platform_set_facility_plan($1, 'business', 'monthly')`, [f.a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(owner((q) => q(`select public.platform_add_grant($1, 'extra_assets', null, 5, 'Reasonable reason', now() + interval '1 day')`, [f.a.facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(owner((q) => q(`insert into public.facility_entitlements (facility_id, org_id, plan_key) values ($1, $2, 'business')`, [f.a.facilityId, f.a.orgId]))).rejects.toThrow(/permission denied/i);
  });
});

describe("premium features are checked in the database", () => {
  const rows = [{ name: "Bulk radio", category: "Radio" }];
  it("bulk registration is refused on Essential and allowed on Standard", async () => {
    await expect(owner((q) => q(`select public.create_assets_bulk($1, $2::jsonb)`, [f.a.facilityId, JSON.stringify(rows)]))).rejects.toThrow(/Bulk asset registration is not included in your Essential plan/);
    const r = await owner((q) => q(`select public.create_assets_bulk($1, $2::jsonb) as r`, [second, JSON.stringify(rows)]));
    expect((r[0]!.r as { created: number }).created).toBe(1);
  });
  it("NFC sign-in can be switched on only with Plus (or a grant), and is off at once after a downgrade", async () => {
    await expect(owner((q) => q(`select public.set_badge_signin($1, true)`, [second]))).rejects.toThrow(/NFC staff sign-in is not included/);
    await setPlan(second, "business");
    await owner((q) => q(`select public.set_badge_signin($1, true)`, [second]));
    expect((await owner((q) => q(`select public.facility_has_feature($1, 'nfc_signin') as ok`, [second])))[0]!.ok).toBe(true);
    await setPlan(second, "professional");
    expect((await owner((q) => q(`select public.facility_has_feature($1, 'nfc_signin') as ok`, [second])))[0]!.ok).toBe(false);
    const r = await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: { ok: boolean } }>(`select public.resolve_badge($1, $2, 'src:x') as r`, [second, "a".repeat(64)])).rows[0]!.r);
    expect(r.ok).toBe(false);
  });
  it("a temporary feature grant enables it for that facility only, and a restricted subscription turns premium features off", async () => {
    await op((q) => q(`select public.platform_add_grant($1, 'feature', 'nfc_signin', null, 'Pilot of badge sign-in', now() + interval '14 days')`, [second]));
    expect((await owner((q) => q(`select public.facility_has_feature($1, 'nfc_signin') as ok`, [second])))[0]!.ok).toBe(true);
    expect((await owner((q) => q(`select public.facility_has_feature($1, 'nfc_signin') as ok`, [f.a.facilityId])))[0]!.ok).toBe(false);
    await db.query(`update public.org_billing set plan_key = 'professional', status = 'cancelled' where org_id = $1`, [f.a.orgId]);
    expect((await owner((q) => q(`select public.facility_has_feature($1, 'nfc_signin') as ok`, [second])))[0]!.ok).toBe(false);
    await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active' where org_id = $1`, [f.a.orgId]);
  });
  it("organisations on the pilot keep every feature", async () => {
    expect((await withRole(db, "authenticated", f.b.userId, async (tx) => (await tx.query<{ ok: boolean }>(`select public.facility_has_feature($1, 'nfc_signin') as ok`, [f.b.facilityId])).rows[0]!.ok))).toBe(true);
  });
  it("another organisation cannot ask about this facility", async () => {
    await expect(withRole(db, "authenticated", f.b.userId, (tx) => tx.query(`select public.facility_has_feature($1, 'nfc_signin')`, [second]))).rejects.toThrow(/Not authorised/);
  });
});

describe("the grace period is seven days", () => {
  it("restricts growth after seven days past due, not before", async () => {
    const t = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
    await db.query(`update public.org_billing set plan_key = 'professional', status = 'past_due', past_due_since = $2 where org_id = $1`, [f.b.orgId, t(-6)]);
    expect((await db.query<{ r: string | null }>(`select public._billing_block_reason($1) as r`, [f.b.orgId])).rows[0]!.r).toBeNull();
    await db.query(`update public.org_billing set past_due_since = $2 where org_id = $1`, [f.b.orgId, t(-8)]);
    expect((await db.query<{ r: string | null }>(`select public._billing_block_reason($1) as r`, [f.b.orgId])).rows[0]!.r).toMatch(/has not gone through/);
  });
});
