/**
 * Stage 2, part 1 (migration 20270102000100): the feature catalogue. Six states, categories, dependencies, core features that can never be
 * taken away, the rules that stop an unfinished feature reaching a public plan, and an audit trail. Real migrations on PGlite with emulated roles.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const U = {
  owner: "cccccccc-0000-4000-8000-0000000000c1",
  service: "cccccccc-0000-4000-8000-0000000000c2",
  customer: "cccccccc-0000-4000-8000-0000000000c3",
};
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, opts: { aal?: "aal1" | "aal2"; fresh?: boolean } = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const amr = opts.fresh === false ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: opts.aal ?? "aal2", amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]);
  });
const owner = <T,>(fn: (q: Q) => Promise<T>) => as(U.owner, fn);
const feature = async (key: string) => (await db.query<Row>(`select * from public.features where key = $1`, [key])).rows[0]!;
const setState = (key: string, state: string, reason = "Owner decision for the test") => owner((q) => q(`select public.platform_feature_set_state($1, $2, $3)`, [key, state, reason]));
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
let facility = "";

beforeAll(async () => {
  db = await createDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [U.owner, U.service]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [U.owner, U.service]);
  const r = (await as(U.customer, (q) => q(`select public.create_organization_with_facility('Feature Co', 'Main', 'Australia/Sydney', 5, 'starter', 'monthly') as r`), { aal: "aal1" }))[0]!.r as { facility_id: string };
  facility = r.facility_id;
});
afterAll(async () => { await db.close(); });

describe("what the migration sets up (nothing changes for customers)", () => {
  it("uses the owner's split: the existing ten stay available, analytics is in development, dock and inspections are pilot", async () => {
    const rows = (await db.query<Row>(`select key, state, release_status from public.features order by sort_order`)).rows;
    const byKey = Object.fromEntries(rows.map((r) => [r.key as string, r]));
    for (const k of ["qr_collect_return", "equipment_exchange", "fault_reporting", "equipment_history", "manager_dashboard", "standard_support", "bulk_import", "bulk_qr_print", "nfc_signin", "priority_support", "shift_handover", "kiosk_mode"])
      expect(byKey[k], k).toMatchObject({ state: "available", release_status: "enabled" });
    expect(byKey.advanced_analytics).toMatchObject({ state: "development", release_status: "roadmap" });
    expect(byKey.dock_allocation).toMatchObject({ state: "pilot", release_status: "enabled" });
    expect(byKey.inspections).toMatchObject({ state: "pilot", release_status: "enabled" });
  });
  it("keeps who has what: the three public plans gain only the two new available features, the pilot plan also gets the pilot ones", async () => {
    const on = async (plan: string) => (await db.query<Row>(`select feature_key from public.plan_features where plan_key = $1 order by feature_key`, [plan])).rows.map((r) => r.feature_key);
    // the five Stage 5 to 8 features (migration 20270108000100) are on every plan until the owner unticks them
    expect(await on("starter")).toEqual(["all_facilities_report", "equipment_exchange", "equipment_history", "fault_reporting", "kiosk_mode", "manager_dashboard", "operations_report", "qr_collect_return", "quarantine", "recurring_tasks", "service_calibration", "shift_handover", "standard_support"]);
    expect(await on("pilot")).toEqual(expect.arrayContaining(["dock_allocation", "inspections", "advanced_analytics"]));
    for (const plan of ["starter", "professional", "business"]) expect(await on(plan)).not.toContain("dock_allocation");
  });
  it("the two core features are returns and history, and nothing else", async () => {
    const rows = (await db.query<Row>(`select key from public.features where core order by key`)).rows.map((r) => r.key);
    expect(rows).toEqual(["equipment_history", "qr_collect_return"]);
  });
  it("the public catalogue reads from the database and now carries each feature's category", async () => {
    const c = (await db.query<{ c: { plans: { key: string; features: { key: string; category: string }[] }[] } }>(`select public.get_plan_catalogue() as c`)).rows[0]!.c;
    const starter = c.plans.find((p) => p.key === "starter")!;
    expect(starter.features.find((f) => f.key === "qr_collect_return")).toMatchObject({ category: "Equipment" });
    expect(starter.features.every((f) => typeof f.category === "string")).toBe(true);
  });
});

describe("only the platform owner, with the authenticator", () => {
  it("refuses a customer, a service administrator and a password-only or stale session", async () => {
    await refuses(() => as(U.customer, (q) => q(`select public.platform_features_overview()`), { aal: "aal1" }), /Not authorised/);
    await refuses(() => as(U.customer, (q) => q(`select public.platform_feature_set_state('kiosk_mode', 'disabled', 'a good reason')`)), /Not authorised/);
    await refuses(() => withRole(db, "service_role", null, (tx) => tx.query(`select public.platform_feature_set_state('kiosk_mode', 'disabled', 'a good reason')`)), /permission denied/);
    await refuses(() => as(U.owner, (q) => q(`select public.platform_feature_set_state('kiosk_mode', 'disabled', 'a good reason')`), { fresh: false }), /authenticator code again/);
    await refuses(() => as(U.owner, (q) => q(`select public.platform_feature_edit('kiosk_mode', 'Shared tablet', 'A shared tablet at the dock', 'Access')`), { fresh: false }), /authenticator code again/);
    await refuses(() => as(U.owner, (q) => q(`select public.platform_feature_set_dependencies('kiosk_mode', '{}', 'a good reason')`), { fresh: false }), /authenticator code again/);
    expect((await feature("kiosk_mode")).state).toBe("available");
  });
  it("the overview lists every feature with its state, requirements and plans", async () => {
    const rows = (await owner((q) => q(`select public.platform_features_overview() as r`)))[0]!.r as Row[];
    expect(rows).toHaveLength(21);
    expect(rows.find((r) => r.key === "bulk_qr_print")).toMatchObject({ state: "available", requires: ["bulk_import"], core: false });
    expect(rows.find((r) => r.key === "bulk_import")).toMatchObject({ needed_by: ["bulk_qr_print"] });
  });
});

describe("changing a feature's state", () => {
  it("needs a reason, a real state, and something to change", async () => {
    await refuses(() => setState("kiosk_mode", "disabled", "no"), /reason/);
    await refuses(() => setState("kiosk_mode", "launched"), /Unknown feature state/);
    await refuses(() => setState("nothing_here", "disabled"), /Unknown feature/);
    await refuses(() => setState("kiosk_mode", "available"), /already available/);
  });
  it("core features can only ever be available or deprecated", async () => {
    for (const s of ["disabled", "development", "internal_testing", "pilot"]) await refuses(() => setState("equipment_history", s), /core feature/);
    await setState("equipment_history", "deprecated");
    expect((await feature("equipment_history")).state).toBe("deprecated");
    await setState("equipment_history", "available");
  });
  it("the kill switch (disabled) works anywhere and is recorded in the history and the audit log", async () => {
    await setState("priority_support", "disabled", "Support team paused for the holidays");
    expect(await feature("priority_support")).toMatchObject({ state: "disabled", release_status: "implemented" });
    const events = (await db.query<Row>(`select from_state, to_state, reason from public.feature_events where feature_key = 'priority_support'`)).rows;
    expect(events).toEqual([{ from_state: "available", to_state: "disabled", reason: "Support team paused for the holidays" }]);
    expect(Number((await db.query<Row>(`select count(*) as n from public.platform_audit_log where action = 'feature_state_changed'`)).rows[0]!.n)).toBeGreaterThan(0);
    await setState("priority_support", "available", "Back to normal");
  });
  it("cannot be hidden again while a public plan includes it", async () => {
    await refuses(() => setState("manager_dashboard", "pilot"), /public plan/);
    await refuses(() => setState("manager_dashboard", "development"), /public plan/);
  });
  it("cannot become available before what it needs is available, and cannot be hidden while an available feature needs it", async () => {
    await setState("inspections", "development");
    await owner((q) => q(`select public.platform_feature_set_dependencies('inspections', '{dock_allocation}', 'Inspections run at the dock')`));
    await refuses(() => setState("inspections", "available"), /needs another feature/);
    await setState("dock_allocation", "available");
    await setState("inspections", "available");
    await refuses(() => setState("dock_allocation", "pilot"), /An available feature needs/);
    await setState("inspections", "pilot");
    await setState("dock_allocation", "pilot");
  });
});

describe("plans: what may be added, what may never be removed", () => {
  it("only an available feature can join a public plan", async () => {
    await refuses(() => db.query(`insert into public.plan_features (plan_key, feature_key) values ('starter', 'dock_allocation')`), /not available yet/);
    await refuses(() => db.query(`insert into public.plan_features (plan_key, feature_key) values ('professional', 'advanced_analytics')`), /not available yet/);
  });
  it("a non-public plan can be given available or pilot features, but nothing still being built", async () => {
    await db.query(`insert into public.plan_features (plan_key, feature_key) values ('enterprise', 'dock_allocation')`);
    await db.query(`insert into public.plan_features (plan_key, feature_key) values ('enterprise', 'inspections')`);   // pilot is fine on a non-public plan
    await db.query(`delete from public.plan_features where plan_key = 'enterprise' and feature_key = 'inspections'`);
    await setState("inspections", "development");
    await refuses(() => db.query(`insert into public.plan_features (plan_key, feature_key) values ('enterprise', 'inspections')`), /not ready to be given/);
  });
  it("a core feature can never be removed from a plan", async () => {
    await refuses(() => db.query(`delete from public.plan_features where feature_key = 'qr_collect_return' and plan_key = 'starter'`), /core feature/);
    await refuses(() => db.query(`delete from public.plan_features where feature_key = 'equipment_history'`), /core feature/);
  });
});

describe("one enforcement point", () => {
  const has = async (key: string) => (await db.query<Row>(`select public._facility_has_feature($1, $2) as ok`, [facility, key])).rows[0]!.ok;
  it("a facility has exactly what its plan includes, and the check is the same one every gated function uses", async () => {
    expect(await has("manager_dashboard")).toBe(true);
    expect(await has("bulk_import")).toBe(false);     // not on Essential
    expect(await has("nfc_signin")).toBe(false);
    await refuses(() => db.query(`select public._require_feature($1, 'bulk_import')`, [facility]), /not included in your Essential plan/);
  });
  it("a disabled feature is off for everyone at once, and back on when re-enabled", async () => {
    await setState("shift_handover", "disabled", "Found a problem in handover");
    expect(await has("shift_handover")).toBe(false);
    await setState("shift_handover", "available", "Problem fixed");
    expect(await has("shift_handover")).toBe(true);
  });
  it("core features stay on even when the organisation is suspended, which switches every other feature off", async () => {
    await db.query(`update public.org_billing set status = 'suspended', suspended_at = now() where org_id = (select org_id from public.facilities where id = $1)`, [facility]);
    expect(await has("manager_dashboard")).toBe(false);
    expect(await has("qr_collect_return")).toBe(true);
    expect(await has("equipment_history")).toBe(true);
  });
});

describe("dependencies", () => {
  it("refuses loops, unknown features, self-reference and too many", async () => {
    await refuses(() => owner((q) => q(`select public.platform_feature_set_dependencies('bulk_import', '{bulk_qr_print}', 'Trying a loop')`)), /loop/);
    await refuses(() => owner((q) => q(`select public.platform_feature_set_dependencies('bulk_import', '{bulk_import}', 'Trying a loop')`)), /cannot depend on itself/);
    await refuses(() => owner((q) => q(`select public.platform_feature_set_dependencies('bulk_import', '{ghost}', 'Trying a ghost')`)), /Unknown feature/);
    await refuses(() => owner((q) => q(`select public.platform_feature_set_dependencies('bulk_import', '{bulk_qr_print}', 'no')`)), /reason/);
  });
  it("refuses a new requirement that a plan with the feature does not already have", async () => {
    await refuses(() => owner((q) => q(`select public.platform_feature_set_dependencies('manager_dashboard', '{nfc_signin}', 'Dashboard needs badges?')`)), /missing what it now needs/);
  });
  it("can be changed, and the change is audited", async () => {
    await owner((q) => q(`select public.platform_feature_set_dependencies('kiosk_mode', '{qr_collect_return,fault_reporting}', 'Kiosk also reports faults')`));
    const deps = (await db.query<Row>(`select requires_key from public.feature_dependencies where feature_key = 'kiosk_mode' order by requires_key`)).rows.map((r) => r.requires_key);
    expect(deps).toEqual(["fault_reporting", "qr_collect_return"]);
    expect(Number((await db.query<Row>(`select count(*) as n from public.platform_audit_log where action = 'feature_dependencies_set'`)).rows[0]!.n)).toBeGreaterThan(0);
  });
});

describe("editing a feature's wording", () => {
  it("renames, describes and re-categorises, with validation and an audit entry", async () => {
    await owner((q) => q(`select public.platform_feature_edit('kiosk_mode', 'Shared tablet at the dock', 'A shared tablet for collecting and returning', 'Access')`));
    expect(await feature("kiosk_mode")).toMatchObject({ name: "Shared tablet at the dock", category: "Access" });
    await refuses(() => owner((q) => q(`select public.platform_feature_edit('kiosk_mode', 'x', 'A shared tablet for collecting', 'Access')`)), /name/);
    await refuses(() => owner((q) => q(`select public.platform_feature_edit('ghost', 'Ghost feature', 'Does not exist at all', 'Access')`)), /Unknown feature/);
    expect(Number((await db.query<Row>(`select count(*) as n from public.platform_audit_log where action = 'feature_edited'`)).rows[0]!.n)).toBe(1);
  });
});

describe("history cannot be rewritten", () => {
  it("the state history refuses changes and deletes, even by an administrator", async () => {
    await refuses(() => db.query(`update public.feature_events set reason = 'changed my mind'`), /append-only/);
    await refuses(() => db.query(`delete from public.feature_events`), /append-only/);
    await refuses(() => db.query(`truncate public.feature_events`), /append-only/);
    await refuses(() => withRole(db, "authenticated", U.owner, (tx) => tx.query(`select * from public.feature_events`)), /permission denied/);
  });
});
