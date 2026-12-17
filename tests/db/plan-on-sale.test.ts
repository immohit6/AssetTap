/**
 * Plan on/off switch (migration 20270119000500): the owner can switch each public plan off and on again.
 * Off = not in the public catalogue, not offered in upgrade prompts; customers already on it are untouched.
 * Real migrations on PGlite with emulated roles.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const U = {
  owner: "cccccccc-0000-4000-8000-0000000000e1",
  service: "cccccccc-0000-4000-8000-0000000000e2",
  customer: "cccccccc-0000-4000-8000-0000000000e3",   // owns an organisation on Essential
  other: "cccccccc-0000-4000-8000-0000000000e4",      // owns an unrelated organisation on Standard
};
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, opts: { aal?: "aal1" | "aal2"; fresh?: boolean } = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const amr = opts.fresh === false ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: opts.aal ?? "aal2", amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]);
  });
const owner = <T,>(fn: (q: Q) => Promise<T>) => as(U.owner, fn);
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
const setOnSale = (plan: string, on: boolean | null, reason = "Taking it off for now") =>
  owner((q) => q(`select public.platform_plan_set_on_sale($1, $2, $3) as r`, [plan, on, reason]));
const catalogue = async () => ((await db.query<{ c: { plans: { key: string }[] } }>(`select public.get_plan_catalogue() as c`)).rows[0]!.c.plans.map((p) => p.key));
const onSale = async (key: string) => (await db.query<{ on_sale: boolean }>(`select on_sale from public.plans where key = $1`, [key])).rows[0]!.on_sale;
let seen = 0;   // the audit log is append-only, so each test only looks at rows written after it started
const log = async () => (await db.query<Row>(`select action, detail, previous_value, new_value from public.platform_audit_log where action = 'plan_on_sale_set' order by created_at, id`)).rows.slice(seen);
let facility = ""; let otherFacility = "";

beforeAll(async () => {
  db = await createDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [U.owner, U.service]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [U.owner, U.service]);
  const mk = async (user: string, name: string, plan: string) =>
    ((await as(user, (q) => q(`select public.create_organization_with_facility($1, 'Main', 'Australia/Sydney', 5, $2, 'monthly') as r`, [name, plan]), { aal: "aal1" }))[0]!.r as { facility_id: string }).facility_id;
  facility = await mk(U.customer, "Essential Co", "starter");
  otherFacility = await mk(U.other, "Standard Co", "professional");
  await db.exec(`update public.org_billing set status = 'active'`);   // paid up, so upgrade prompts and limits behave as for a real customer
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`update public.plans set on_sale = true`);
  seen = (await db.query<Row>(`select id from public.platform_audit_log where action = 'plan_on_sale_set'`)).rows.length;
});

describe("defaults", () => {
  it("every plan is on sale, so nothing changes until the owner switches one off", async () => {
    expect((await db.query<{ key: string; on_sale: boolean }>(`select key, on_sale from public.plans`)).rows.every((r) => r.on_sale)).toBe(true);
    expect(await catalogue()).toEqual(["starter", "professional", "business"]);
  });
});

describe("switching a plan off and on", () => {
  it("takes it out of the public catalogue, keeps the others in their order, and puts it back when switched on", async () => {
    const off = (await setOnSale("professional", false))[0]!.r as { on_sale: boolean; changed: boolean };
    expect(off).toEqual({ plan: "professional", on_sale: false, changed: true });
    expect(await catalogue()).toEqual(["starter", "business"]);
    const preview = (await owner((q) => q(`select public.platform_plan_preview('professional') as r`)))[0]!.r as { shown_publicly: boolean };
    expect(preview.shown_publicly).toBe(false);
    await setOnSale("professional", true);
    expect(await catalogue()).toEqual(["starter", "professional", "business"]);
  });
  it("can switch off each of the three plans (one at a time, never the last)", async () => {
    for (const k of ["starter", "professional", "business"]) {
      await setOnSale(k, false);
      expect(await catalogue()).toEqual(["starter", "professional", "business"].filter((x) => x !== k));
      await setOnSale(k, true);
    }
  });
  it("does nothing, and writes nothing, when the plan is already in that state", async () => {
    const same = (await setOnSale("business", true))[0]!.r as { changed: boolean };
    expect(same.changed).toBe(false);
    await setOnSale("business", false);
    const again = (await setOnSale("business", false))[0]!.r as { changed: boolean };
    expect(again.changed).toBe(false);
    expect((await log()).length).toBe(1);
  });
  it("records who did what and why in the owner audit log, with the old and new state", async () => {
    await setOnSale("business", false, "Not ready to sell Plus yet");
    const rows = await log();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ previous_value: "on", new_value: "off" });
    expect(String(rows[0]!.detail)).toContain("business");
    expect(String(rows[0]!.detail)).toContain("Not ready to sell Plus yet");
  });
  it("never lets the last plan on sale be switched off (the website would have no plans)", async () => {
    await setOnSale("starter", false); await setOnSale("professional", false);
    expect(await catalogue()).toEqual(["business"]);
    await refuses(() => setOnSale("business", false), /At least one plan must stay on sale/);
    expect(await onSale("business")).toBe(true);
  });
  it("does not count a plan with no published price as one that is left on sale", async () => {
    await db.exec(`alter table public.plan_versions disable trigger user; update public.plan_versions set status = 'retired', retired_at = now() where plan_key = 'business' and status = 'published'`);
    try {
      await setOnSale("starter", false);
      await refuses(() => setOnSale("professional", false), /At least one plan must stay on sale/);
    } finally { await db.exec(`update public.plan_versions set status = 'published', retired_at = null where plan_key = 'business' and status = 'retired'; alter table public.plan_versions enable trigger user`); }
  });
});

describe("who may switch a plan", () => {
  it("refuses a customer, a service administrator, a stale session and a session without the authenticator", async () => {
    const call = `select public.platform_plan_set_on_sale('business', false, 'Trying it out')`;
    await refuses(() => as(U.customer, (q) => q(call)), /Not authorised/);
    await refuses(() => as(U.service, (q) => q(call)), /Not authorised/);
    await refuses(() => as(U.owner, (q) => q(call), { fresh: false }), /authenticator code again/);
    await refuses(() => as(U.owner, (q) => q(call), { aal: "aal1", fresh: false }), /authenticator code|Not authorised/);
    expect(await onSale("business")).toBe(true);
  });
  it("refuses anonymous and service-role callers, and the list is owner only too", async () => {
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.platform_plan_set_on_sale('business', false, 'Trying it out')`)), /permission denied/);
    await refuses(() => withRole(db, "service_role", null, (tx) => tx.query(`select public.platform_plan_set_on_sale('business', false, 'Trying it out')`)), /permission denied/);
    await refuses(() => as(U.customer, (q) => q(`select public.platform_plan_visibility()`)), /Not authorised/);
    await refuses(() => as(U.service, (q) => q(`select public.platform_plan_visibility()`)), /Not authorised/);
  });
  it("checks the input: a reason of 5 to 300 characters, a real public plan, and on or off", async () => {
    await refuses(() => setOnSale("business", false, "no"), /Give a reason/);
    await refuses(() => setOnSale("business", false, "x".repeat(301)), /Give a reason/);
    await refuses(() => setOnSale("business", null), /Choose on or off/);
    for (const bad of ["pilot", "enterprise", "custom_ultra", "nope", "", "business; drop table plans"]) await refuses(() => setOnSale(bad, false), /Unknown plan/);
    expect(await catalogue()).toEqual(["starter", "professional", "business"]);
  });
  it("keeps the helper that decides what is on sale closed to everyone but the server", async () => {
    await refuses(() => as(U.customer, (q) => q(`select public._plan_on_sale('business')`)), /permission denied/);
    expect(((await db.query<Row>(`select public._plan_on_sale('business') as v`)).rows[0]!.v)).toBe(true);
    await setOnSale("business", false);
    expect(((await db.query<Row>(`select public._plan_on_sale('business') as v`)).rows[0]!.v)).toBe(false);
    expect(((await db.query<Row>(`select public._plan_on_sale('pilot') as v`)).rows[0]!.v)).toBe(false);   // never a public plan
  });
});

describe("customers already on a switched-off plan", () => {
  it("keep their plan, their limits and their features", async () => {
    const before = (await db.query<Row>(`select plan_key from public.facility_entitlements where facility_id = $1`, [otherFacility])).rows[0]!.plan_key;
    await setOnSale("professional", false);
    expect((await db.query<Row>(`select plan_key from public.facility_entitlements where facility_id = $1`, [otherFacility])).rows[0]!.plan_key).toBe(before);
    expect((await db.query<Row>(`select (public._facility_plan($1)).key as k`, [otherFacility])).rows[0]!.k).toBe("professional");
    const features = (await db.query<Row>(`select count(*)::int as n from public.plan_features where plan_key = 'professional'`)).rows[0]!.n as number;
    expect(features).toBeGreaterThan(0);
  });
  it("are counted in the owner's list, so the owner can see who is on a plan before switching it off", async () => {
    const list = (await owner((q) => q(`select public.platform_plan_visibility() as r`)))[0]!.r as { key: string; on_sale: boolean; organisations: number }[];
    expect(list.map((p) => p.key)).toEqual(["starter", "professional", "business"]);
    expect(list.find((p) => p.key === "starter")!.organisations).toBe(1);
    expect(list.find((p) => p.key === "professional")!.organisations).toBe(1);
    expect(list.find((p) => p.key === "business")!.organisations).toBe(0);
    await setOnSale("business", false);
    expect(((await owner((q) => q(`select public.platform_plan_visibility() as r`)))[0]!.r as { key: string; on_sale: boolean }[]).find((p) => p.key === "business")!.on_sale).toBe(false);
  });
});

describe("upgrade prompts", () => {
  const options = (user: string, fac: string) => as(user, async (q) => (await q(`select public.upgrade_options($1) as r`, [fac]))[0]!.r as {
    next_plan: { plan: string } | null; locked_features: { key: string; unlocked_by: { plan: string } }[] });
  it("offers the next plan up, and skips a switched-off plan", async () => {
    expect((await options(U.customer, facility)).next_plan?.plan).toBe("professional");
    await setOnSale("professional", false);
    const o = await options(U.customer, facility);
    expect(o.next_plan?.plan).toBe("business");
    expect(o.locked_features.length).toBeGreaterThan(0);
    expect(o.locked_features.every((f) => f.unlocked_by.plan !== "professional")).toBe(true);
  });
  it("offers nothing to move up to when every higher plan is switched off", async () => {
    await setOnSale("professional", false); await setOnSale("business", false);
    const o = await options(U.customer, facility);
    expect(o.next_plan).toBeNull();
    expect(o.locked_features).toEqual([]);
  });
  it("tells a person who cannot change the plan that there is nothing to ask for when no higher plan is on sale", async () => {
    await db.exec(`insert into public.memberships (user_id, org_id, role) select '${U.service}', org_id, 'facility_manager' from public.facilities where id = '${facility}'`);
    await db.exec(`insert into public.facility_grants (user_id, org_id, facility_id) select '${U.service}', org_id, id from public.facilities where id = '${facility}'`);
    const ask = () => as(U.service, async (q) => (await q(`select public.upgrade_request_create($1, null) as r`, [facility]))[0]!.r as { status: string });
    await setOnSale("professional", false); await setOnSale("business", false);
    expect((await ask()).status).toBe("not_needed");
  });
});

describe("isolation", () => {
  it("lets no customer read or change the switch, and the catalogue is the same for everyone", async () => {
    await refuses(() => as(U.other, (q) => q(`select public.platform_plan_set_on_sale('starter', false, 'Sneaky change')`)), /Not authorised/);
    await refuses(() => as(U.other, (q) => q(`update public.plans set on_sale = false`)), /permission denied/);
    expect(await onSale("starter")).toBe(true);
  });
});
