/**
 * Stage 2, part 2 (migration 20270102000200): the plan builder. Create and duplicate custom plans, edit them, choose their features under the
 * catalogue rules, archive and restore, reorder the public plans, preview the public entry. Real migrations on PGlite with emulated roles.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const U = {
  owner: "cccccccc-0000-4000-8000-0000000000d1",
  service: "cccccccc-0000-4000-8000-0000000000d2",
  customer: "cccccccc-0000-4000-8000-0000000000d3",
};
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, opts: { aal?: "aal1" | "aal2"; fresh?: boolean } = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const amr = opts.fresh === false ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: opts.aal ?? "aal2", amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]);
  });
const owner = <T,>(fn: (q: Q) => Promise<T>) => as(U.owner, fn);
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
const create = async (name: string, from = "professional") => (await owner((q) => q(`select public.platform_plan_create($1, $2, 'Plan for a large customer') as r`, [name, from])))[0]!.r as string;
const plan = async (key: string) => (await db.query<Row>(`select * from public.plans where key = $1`, [key])).rows[0]!;
const featuresOf = async (key: string) => (await db.query<Row>(`select feature_key from public.plan_features where plan_key = $1 order by feature_key`, [key])).rows.map((r) => r.feature_key as string);
const setFeatures = (key: string, list: string[], reason = "Choosing the features") => owner((q) => q(`select public.platform_plan_set_features($1, $2::text[], $3) as r`, [key, list, reason]));
let facility = "";

beforeAll(async () => {
  db = await createDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [U.owner, U.service]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [U.owner, U.service]);
  const r = (await as(U.customer, (q) => q(`select public.create_organization_with_facility('Builder Co', 'Main', 'Australia/Sydney', 5, 'starter', 'monthly') as r`), { aal: "aal1" }))[0]!.r as { facility_id: string };
  facility = r.facility_id;
});
afterAll(async () => { await db.close(); });

describe("only the platform owner, with the authenticator", () => {
  it("refuses a customer, a service administrator, a service-role caller and a stale session", async () => {
    const calls = [
      `select public.platform_plans_overview()`,
      `select public.platform_plan_preview('starter')`,
      `select public.platform_plan_create('Another plan', 'starter', 'a good reason')`,
      `select public.platform_plan_set_features('starter', '{}', 'a good reason')`,
      `select public.platform_plan_reorder('{starter,professional,business}', 'a good reason')`,
    ];
    for (const sql of calls) {
      await refuses(() => as(U.customer, (q) => q(sql), { aal: "aal1" }), /Not authorised/);
      await refuses(() => withRole(db, "service_role", null, (tx) => tx.query(sql)), /permission denied/);
    }
    for (const sql of calls.slice(2)) await refuses(() => as(U.owner, (q) => q(sql), { fresh: false }), /authenticator code again/);
    await refuses(() => as(U.service, (q) => q(`select public.platform_plan_create('Service plan', 'starter', 'a good reason')`), { aal: "aal2" }), /Not authorised|authenticator/);
  });
});

describe("creating and duplicating", () => {
  it("makes a private plan that copies limits, prices and features, with a key that starts custom_", async () => {
    const key = await create("Big Group Plan");
    expect(key).toBe("custom_big_group_plan");
    const src = await plan("professional"), p = await plan(key);
    expect(p).toMatchObject({ name: "Big Group Plan", is_public: false, archived_at: null, version: 1,
      max_assets: src.max_assets, monthly_cents: src.monthly_cents, annual_cents: src.annual_cents, per_facility: src.per_facility });
    expect(await featuresOf(key)).toEqual(await featuresOf("professional"));
    expect(Number(p.sort_order)).toBeGreaterThan(Number((await plan("business")).sort_order));
  });
  it("a second plan with the same name gets its own key; the copy never changes the original", async () => {
    const before = await featuresOf("professional");
    expect(await create("Big Group Plan")).toBe("custom_big_group_plan_2");
    expect(await featuresOf("professional")).toEqual(before);
  });
  it("copying the pilot plan keeps pilot features but never anything still being built", async () => {
    const key = await create("Pilot copy", "pilot");
    const f = await featuresOf(key);
    expect(f).toEqual(expect.arrayContaining(["dock_allocation", "inspections"]));
    expect(f).not.toContain("advanced_analytics");
  });
  it("needs a real name, a reason and a plan to copy", async () => {
    await refuses(() => owner((q) => q(`select public.platform_plan_create('ab', 'starter', 'a good reason')`)), /name/);
    await refuses(() => owner((q) => q(`select public.platform_plan_create('!!!!', 'starter', 'a good reason')`)), /letters or numbers/);
    await refuses(() => owner((q) => q(`select public.platform_plan_create('Fine name', 'starter', 'no')`)), /reason/);
    await refuses(() => owner((q) => q(`select public.platform_plan_create('Fine name', 'ghost', 'a good reason')`)), /Unknown plan to copy/);
  });
  it("is recorded in the owner audit log, and the plan never appears in the public catalogue", async () => {
    expect(Number((await db.query<Row>(`select count(*) as n from public.platform_audit_log where action = 'plan_created'`)).rows[0]!.n)).toBeGreaterThanOrEqual(3);
    const c = (await db.query<{ c: { plans: { key: string }[] } }>(`select public.get_plan_catalogue() as c`)).rows[0]!.c;
    expect(c.plans.map((p) => p.key)).toEqual(["starter", "professional", "business"]);
  });
});

describe("overview and preview", () => {
  it("the overview lists every plan with its limits, features and who is on it", async () => {
    const rows = (await owner((q) => q(`select public.platform_plans_overview() as r`)))[0]!.r as Row[];
    const byKey = Object.fromEntries(rows.map((r) => [r.key as string, r]));
    expect(byKey.starter).toMatchObject({ is_public: true, custom: false, archived: false });
    expect(byKey.custom_big_group_plan).toMatchObject({ is_public: false, custom: true, organisations: 0, facilities: 0 });
    expect(byKey.starter!.facilities).toBe(1);
    expect((byKey.professional!.features as Row[]).every((f) => typeof f.state === "string")).toBe(true);
  });
  it("the preview of a public plan is exactly its public catalogue entry; a custom plan is flagged as not shown", async () => {
    const entry = (await db.query<{ c: { plans: Row[] } }>(`select public.get_plan_catalogue() as c`)).rows[0]!.c.plans.find((p) => p.key === "starter");
    const pv = (await owner((q) => q(`select public.platform_plan_preview('starter') as r`)))[0]!.r as { shown_publicly: boolean; entry: Row };
    expect(pv.shown_publicly).toBe(true);
    expect(pv.entry).toEqual(entry);
    expect(((await owner((q) => q(`select public.platform_plan_preview('custom_big_group_plan') as r`)))[0]!.r as { shown_publicly: boolean }).shown_publicly).toBe(false);
    await refuses(() => owner((q) => q(`select public.platform_plan_preview('ghost')`)), /Unknown plan/);
  });
});

describe("editing a custom plan", () => {
  const edit = (key: string, over: Partial<Record<string, number | string | null>> = {}) => {
    const v = { name: "Big Group Plan", fac: null, assets: 200, staff: null, kiosks: null, monthly: 9900, annual: 99000, ...over };
    return owner((q) => q(`select public.platform_plan_update_custom($1, $2, $3, $4, $5, $6, $7, $8, 'Agreed with the customer')`, [key, v.name, v.fac, v.assets, v.staff, v.kiosks, v.monthly, v.annual]));
  };
  it("changes name, limits and prices (blank = unlimited) and is audited", async () => {
    await edit("custom_big_group_plan", { name: "Big Group (agreed)", assets: 200 });
    expect(await plan("custom_big_group_plan")).toMatchObject({ name: "Big Group (agreed)", max_assets: 200, monthly_cents: 9900, annual_cents: 99000, max_facilities: null });
    expect(Number((await db.query<Row>(`select count(*) as n from public.platform_audit_log where action = 'plan_edited'`)).rows[0]!.n)).toBe(1);
  });
  it("is only for custom plans: public plans change through plan versions", async () => {
    await refuses(() => edit("starter"), /Only a custom plan/);
    await refuses(() => edit("pilot"), /Only a custom plan/);
  });
  it("validates every input", async () => {
    await refuses(() => edit("custom_big_group_plan", { name: "ab" }), /name/);
    await refuses(() => edit("custom_big_group_plan", { assets: 0 }), /limit is 1 to 100000/);
    await refuses(() => edit("custom_big_group_plan", { assets: 100001 }), /limit is 1 to 100000/);
    await refuses(() => edit("custom_big_group_plan", { monthly: -1 }), /whole cents/);
    await refuses(() => edit("custom_big_group_plan", { monthly: null }), /whole cents/);
  });
  it("a limit cannot be lowered while anyone is on the plan, but can be raised or removed", async () => {
    await owner((q) => q(`select public.platform_set_facility_plan($1, 'custom_big_group_plan', 'monthly')`, [facility]));
    await refuses(() => edit("custom_big_group_plan", { assets: 150 }), /cannot be lowered/);
    await edit("custom_big_group_plan", { assets: 400 });
    await edit("custom_big_group_plan", { assets: null });
    expect((await plan("custom_big_group_plan")).max_assets).toBeNull();
    await refuses(() => edit("custom_big_group_plan", { assets: 500 }), /cannot be lowered/);   // unlimited to 500 is lowering
  });
});

describe("choosing a plan's features", () => {
  it("core features are always kept, even if left out of the list", async () => {
    const key = await create("Lean plan", "starter");
    await setFeatures(key, ["fault_reporting"]);
    expect(await featuresOf(key)).toEqual(["equipment_history", "fault_reporting", "qr_collect_return"]);
  });
  it("adds available and pilot features to a custom plan, and reports what changed", async () => {
    const key = await create("Dock plan", "starter");
    const r = (await setFeatures(key, ["fault_reporting", "kiosk_mode", "dock_allocation"]))[0]!.r as { added: string[]; removed: string[] };
    expect(r.added).toEqual(expect.arrayContaining(["dock_allocation"]));
    expect(await featuresOf(key)).toContain("dock_allocation");
  });
  it("refuses a feature still being built, and a feature whose requirement is missing", async () => {
    const key = await create("Strict plan", "starter");
    await refuses(() => setFeatures(key, ["advanced_analytics"]), /not ready to be given/);
    await refuses(() => setFeatures(key, ["bulk_qr_print"]), /needs Bulk asset registration as well/);
    await refuses(() => setFeatures(key, ["ghost_feature"]), /Unknown feature/);
    await setFeatures(key, ["bulk_import", "bulk_qr_print"]);
    expect(await featuresOf(key)).toEqual(expect.arrayContaining(["bulk_import", "bulk_qr_print"]));
  });
  it("a public plan can only take Available features (the pilot ones are refused)", async () => {
    await refuses(async () => setFeatures("professional", [...(await featuresOf("professional")), "dock_allocation"]), /not available yet/);
  });
  it("the pilot plan is fixed: it always has everything", async () => {
    await refuses(() => setFeatures("pilot", ["fault_reporting"]), /always has everything/);
  });
  it("a feature cannot be taken away while anyone is on the plan, but can be when no one is", async () => {
    const key = await create("In use plan", "professional");
    await owner((q) => q(`select public.platform_set_facility_plan($1, $2, 'monthly')`, [facility, key]));
    await refuses(() => setFeatures(key, ["fault_reporting"]), /cannot be taken away/);
    await owner((q) => q(`select public.platform_set_facility_plan($1, 'starter', 'monthly')`, [facility]));
    await setFeatures(key, ["fault_reporting"]);
    expect(await featuresOf(key)).toEqual(["equipment_history", "fault_reporting", "qr_collect_return"]);
  });
  it("needs a reason, and is audited with the number added and removed", async () => {
    await refuses(() => setFeatures("custom_lean_plan", ["fault_reporting"], "no"), /reason/);
    expect(Number((await db.query<Row>(`select count(*) as n from public.platform_audit_log where action = 'plan_features_set'`)).rows[0]!.n)).toBeGreaterThan(0);
  });
});

describe("archiving and restoring", () => {
  it("an archived plan cannot be given to anyone, and a plan in use cannot be archived", async () => {
    const key = await create("Short lived plan", "starter");
    await owner((q) => q(`select public.platform_plan_archive($1, true, 'No longer offered')`, [key]));
    expect((await plan(key)).archived_at).not.toBeNull();
    await refuses(() => owner((q) => q(`select public.platform_set_facility_plan($1, $2, 'monthly')`, [facility, key])), /archived/);
    await refuses(() => owner((q) => q(`select public.platform_plan_archive($1, true, 'Again for no reason')`, [key])), /already archived/);
    await refuses(() => setFeatures(key, ["fault_reporting"]), /archived/);
    await owner((q) => q(`select public.platform_plan_archive($1, false, 'Offered again')`, [key]));
    expect((await plan(key)).archived_at).toBeNull();
    await refuses(() => owner((q) => q(`select public.platform_plan_archive($1, false, 'Restoring a live one')`, [key])), /not archived/);
    await owner((q) => q(`select public.platform_set_facility_plan($1, $2, 'monthly')`, [facility, key]));
    await refuses(() => owner((q) => q(`select public.platform_plan_archive($1, true, 'Archive one in use')`, [key])), /Customers are on this plan/);
    await owner((q) => q(`select public.platform_set_facility_plan($1, 'starter', 'monthly')`, [facility]));
  });
  it("public plans cannot be archived here", async () => {
    await refuses(() => owner((q) => q(`select public.platform_plan_archive('starter', true, 'Hide the entry plan')`)), /Only a custom plan/);
  });
});

describe("reordering the public plans", () => {
  const order = async () => (await db.query<Row>(`select key from public.plans where is_public order by sort_order`)).rows.map((r) => r.key);
  it("changes the order and is audited", async () => {
    await owner((q) => q(`select public.platform_plan_reorder('{business,professional,starter}', 'Trying a reverse order')`));
    expect(await order()).toEqual(["business", "professional", "starter"]);
    const c = (await db.query<{ c: { plans: { key: string }[] } }>(`select public.get_plan_catalogue() as c`)).rows[0]!.c;
    expect(c.plans.map((p) => p.key)).toEqual(["business", "professional", "starter"]);
    await owner((q) => q(`select public.platform_plan_reorder('{starter,professional,business}', 'Back to cheapest first')`));
    expect(await order()).toEqual(["starter", "professional", "business"]);
    expect(Number((await db.query<Row>(`select count(*) as n from public.platform_audit_log where action = 'plans_reordered'`)).rows[0]!.n)).toBe(2);
  });
  it("must list every public plan exactly once", async () => {
    for (const bad of ["{starter,professional}", "{starter,professional,business,custom_big_group_plan}", "{starter,starter,professional}", "{starter,professional,ghost}", "{}"])
      await refuses(() => owner((q) => q(`select public.platform_plan_reorder('${bad}', 'A bad order')`)), /every public plan exactly once/);
    expect(await order()).toEqual(["starter", "professional", "business"]);
  });
});
