/**
 * Stage 3, part 1 (migration 20270103000100): the no-code template engine. Field rules, conditional fields, answer checking, versions that
 * freeze, who may do what (owner, plan-gated facility managers, viewers, other customers), and the starter set. Real migrations on PGlite.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const U = {
  owner: "dddddddd-0000-4000-8000-0000000000d1",
  custA: "dddddddd-0000-4000-8000-0000000000d2",
  custB: "dddddddd-0000-4000-8000-0000000000d3",
  viewer: "dddddddd-0000-4000-8000-0000000000d4",
  plain: "dddddddd-0000-4000-8000-0000000000d5",
};
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, opts: { fresh?: boolean } = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const amr = opts.fresh === false ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: "aal2", amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]);
  });
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
let facA = "", facB = "", facPlain = "";

const def = (fields: unknown[]) => JSON.stringify({ fields });
const text = (key: string, extra: Record<string, unknown> = {}) => ({ key, label: `Label ${key}`, type: "text", ...extra });
const err = async (d: string) => (await db.query<Row>(`select public._form_definition_error($1::jsonb) as e`, [d])).rows[0]!.e as string | null;
const answers = async (d: string, a: unknown) => (await db.query<Row>(`select public._form_answers_error($1::jsonb, $2::jsonb) as e`, [d, JSON.stringify(a)])).rows[0]!.e as string | null;

const create = (user: string, facility: string | null, name: string, d = def([text("a")]), kind = "checklist") =>
  as(user, async (q) => (await q(`select public.form_template_create($1, $2, 'General', $3, 'A form', $4::jsonb) as id`, [facility, kind, name, d]))[0]!.id as string);

beforeAll(async () => {
  db = await createDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner')`, [U.owner]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [U.owner]);
  const mk = async (u: string, n: string) => ((await as(u, (q) => q(`select public.create_organization_with_facility($1, 'Main', 'Australia/Sydney', 5, 'starter', 'monthly') as r`, [n]), { fresh: false }))[0]!.r as { facility_id: string; org_id: string });
  const a = await mk(U.custA, "Forms A"); facA = a.facility_id;
  const b = await mk(U.custB, "Forms B"); facB = b.facility_id;
  const c = await mk(U.plain, "Forms Plain"); facPlain = c.facility_id;
  // A and B have the feature (pilot plan); "Plain" stays on its normal plan without it.
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now() where org_id in (select org_id from public.facilities where id = any ($1::uuid[]))`, [[facA, facB]]);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot' where facility_id = any ($1::uuid[])`, [[facA, facB]]);
  await db.query(`update public.facility_entitlements set plan_key = 'professional' where facility_id = $1`, [facPlain]);
  await db.query(`update public.org_billing set plan_key = 'professional', status = 'active', trial_ends_at = null where org_id = (select org_id from public.facilities where id = $1)`, [facPlain]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [U.viewer, a.org_id]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [U.viewer, a.org_id, facA]);
});
afterAll(async () => { await db.close(); });

describe("field rules", () => {
  it("accepts a good form and every field type", async () => {
    expect(await err(def([
      text("name"), { key: "story", label: "Story", type: "long_text" }, { key: "qty", label: "Qty", type: "number", min: 0, max: 10 },
      { key: "ok", label: "OK?", type: "yes_no" }, { key: "pf", label: "Pass?", type: "pass_fail" },
      { key: "one", label: "One", type: "single_choice", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
      { key: "many", label: "Many", type: "multi_choice", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
      { key: "when", label: "When", type: "date" }, { key: "stars", label: "Stars", type: "rating" },
    ]))).toBeNull();
  });
  it.each([
    ["not an object", `[]`, /list of fields/],
    ["extra top-level key", JSON.stringify({ fields: [text("a")], script: "x" }), /list of fields/],
    ["no fields", def([]), /between 1 and 40/],
    ["41 fields", def(Array.from({ length: 41 }, (_, i) => text(`f${i}`))), /between 1 and 40/],
    ["bad key", def([text("Bad Key")]), /short key/],
    ["duplicate key", def([text("a"), text("a")]), /share the key/],
    ["empty label", def([{ key: "a", label: "  ", type: "text" }]), /needs a label/],
    ["unknown type", def([{ key: "a", label: "A", type: "photo" }]), /unknown type/],
    ["unknown setting", def([{ ...text("a"), onclick: "alert(1)" }]), /not allowed/],
    ["required not boolean", def([{ ...text("a"), required: "yes" }]), /required must be/],
    ["choice without options", def([{ key: "a", label: "A", type: "single_choice" }]), /2 to 20 choices/],
    ["options on text", def([{ ...text("a"), options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] }]), /cannot have choices/],
    ["duplicate option", def([{ key: "a", label: "A", type: "single_choice", options: [{ value: "x", label: "X" }, { value: "x", label: "Y" }] }]), /share a value/],
    ["min on text", def([{ ...text("a"), min: 1 }]), /cannot have a minimum/],
    ["min above max", def([{ key: "a", label: "A", type: "number", min: 5, max: 1 }]), /above the maximum/],
    ["rating beyond 10", def([{ key: "a", label: "A", type: "rating", max: 11 }]), /1 to 10/],
  ])("refuses %s", async (_n, d, re) => { expect(await err(d)).toMatch(re); });

  it("conditional rules may only look at an earlier field of a matching kind", async () => {
    const yn = { key: "ok", label: "OK?", type: "yes_no" };
    expect(await err(def([yn, text("why", { show_if: { field: "ok", equals: false } })]))).toBeNull();
    expect(await err(def([text("why", { show_if: { field: "ok", equals: false } }), yn]))).toMatch(/field above it/);   // a later field: no loops
    expect(await err(def([text("why", { show_if: { field: "why", equals: "x" } })]))).toMatch(/field above it/);        // itself
    expect(await err(def([yn, text("why", { show_if: { field: "ok", equals: "no" } })]))).toMatch(/yes\/no answer with yes or no/);
    expect(await err(def([{ key: "p", label: "P", type: "pass_fail" }, text("w", { show_if: { field: "p", equals: "maybe" } })]))).toMatch(/pass or fail/);
    expect(await err(def([{ key: "c", label: "C", type: "single_choice", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] }, text("w", { show_if: { field: "c", equals: "z" } })]))).toMatch(/one of the choices/);
    expect(await err(def([text("t"), text("w", { show_if: { field: "t", equals: "x" } })]))).toMatch(/kind of field/);
    expect(await err(def([yn, text("w", { show_if: { field: "ok", equals: true, extra: 1 } })]))).toMatch(/not valid/);
  });
});

describe("checking answers", () => {
  const d = def([
    { key: "ok", label: "OK?", type: "yes_no", required: true },
    text("why", { required: true, show_if: { field: "ok", equals: false } }),
    { key: "qty", label: "Qty", type: "number", min: 1, max: 5 },
    { key: "stars", label: "Stars", type: "rating" },
    { key: "pf", label: "PF", type: "pass_fail" },
    { key: "one", label: "One", type: "single_choice", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
    { key: "many", label: "Many", type: "multi_choice", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
    { key: "when", label: "When", type: "date" },
  ]);
  it("accepts complete answers; a hidden field stays unanswered", async () => {
    expect(await answers(d, { ok: true, qty: 3, stars: 4, pf: "pass", one: "a", many: ["a", "b"], when: "2027-02-28" })).toBeNull();
    expect(await answers(d, { ok: false, why: "Cracked" })).toBeNull();
  });
  it("requires what is shown, refuses what is hidden", async () => {
    expect(await answers(d, {})).toMatch(/"OK\?" is required/);
    expect(await answers(d, { ok: false })).toMatch(/"Label why" is required/);
    expect(await answers(d, { ok: true, why: "x" })).toMatch(/should not be answered/);
  });
  it.each([
    [{ ok: true, qty: 9 }, /outside the allowed range/],
    [{ ok: true, qty: "3" }, /enter a number/],
    [{ ok: true, stars: 2.5 }, /whole number/],
    [{ ok: true, stars: 6 }, /outside the allowed range/],
    [{ ok: true, pf: "maybe" }, /pass or fail/],
    [{ ok: true, one: "z" }, /one of the options/],
    [{ ok: true, many: [] }, /at least one/],
    [{ ok: true, many: ["a", "a"] }, /at least one/],
    [{ ok: true, many: ["a", "z"] }, /from the options/],
    [{ ok: true, when: "31/12/2027" }, /date like/],
    [{ ok: true, when: "2027-02-30" }, /real date/],
    [{ ok: "yes" }, /yes or no/],
    [{ ok: true, sneaky: 1 }, /not in the form/],
  ])("refuses %j", async (a, re) => { expect(await answers(d, a)).toMatch(re); });
  it("limits the length of text answers", async () => {
    const t = def([text("t"), { key: "l", label: "L", type: "long_text" }]);
    expect(await answers(t, { t: "x".repeat(201) })).toMatch(/up to 200/);
    expect(await answers(t, { l: "x".repeat(2001) })).toMatch(/up to 2000/);
    expect(await answers(t, { t: "x".repeat(200), l: "y".repeat(2000) })).toBeNull();
  });
});

describe("the starter set", () => {
  it("is published, generic, and every starter form is valid and can be answered", async () => {
    const rows = (await db.query<Row>(`select t.name, v.definition, v.status from public.form_templates t join public.form_template_versions v on v.template_id = t.id where t.org_id is null`)).rows;
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const r of rows) {
      expect(r.status).toBe("published");
      expect((await db.query<Row>(`select public._form_definition_error($1::jsonb) as e`, [JSON.stringify(r.definition)])).rows[0]!.e).toBeNull();
    }
    // no clinical or resident wording anywhere in the starter set
    const all = JSON.stringify(rows).toLowerCase();
    for (const word of ["resident", "patient", "medication", "clinical", "diagnos"]) expect(all).not.toContain(word);
  });
  it("a facility manager sees the starter templates", async () => {
    const list = await as(U.custA, async (q) => (await q(`select public.form_templates_list($1) as r`, [facA]))[0]!.r as { name: string; global: boolean }[]);
    expect(list.filter((t) => t.global).map((t) => t.name)).toContain("Radio check");
  });
});

describe("who may do what", () => {
  it("only the platform owner makes global templates, and needs a fresh authenticator code", async () => {
    await refuses(() => create(U.custA, null, "Sneaky global"), /Not authorised/);
    await refuses(() => as(U.owner, (q) => q(`select public.form_template_create(null, 'checklist', 'General', 'Stale code', '', $1::jsonb)`, [def([text("a")])]), { fresh: false }), /authenticator code again/);
    const id = await create(U.owner, null, "Owner global");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect((await db.query<Row>(`select action from public.platform_audit_log where action = 'form_template_created'`)).rows.length).toBe(1);
  });
  it("a facility without the feature cannot make templates (reading still works)", async () => {
    await refuses(() => create(U.plain, facPlain, "No feature"), /not part of this facility/);
    const list = await as(U.plain, async (q) => (await q(`select public.form_templates_list($1) as r`, [facPlain]))[0]!.r as unknown[]);
    expect(list.length).toBeGreaterThan(0);
  });
  it("a viewer cannot make or change templates", async () => {
    await refuses(() => create(U.viewer, facA, "Viewer form"), /Not authorised/);
  });
  it("a manager with the feature can, and nobody outside the organisation can touch it", async () => {
    const id = await create(U.custA, facA, "Manager form");
    await as(U.custA, (q) => q(`select public.form_template_save_draft($1, 'Manager form', 'x', 'General', $2::jsonb)`, [id, def([text("b")])]));
    for (const call of [
      `select public.form_template_get($1)`,
      `select public.form_template_publish($1)`,
      `select public.form_template_set_archived($1, true)`,
      `select public.form_template_save_draft($1, 'Hijack', '', 'General', '{"fields":[{"key":"a","label":"A","type":"text"}]}'::jsonb)`,
    ]) await refuses(() => as(U.custB, (q) => q(call, [id])), /Not authorised/);
    const list = await as(U.custB, async (q) => (await q(`select public.form_templates_list($1) as r`, [facB]))[0]!.r as { name: string }[]);
    expect(list.map((t) => t.name)).not.toContain("Manager form");
    await refuses(() => as(U.custB, (q) => q(`select public.form_templates_list($1)`, [facA])), /Not authorised/);
  });
  it("a manager cannot change a global template; signed-out and service roles cannot call anything", async () => {
    const g = (await db.query<Row>(`select id from public.form_templates where name = 'Radio check'`)).rows[0]!.id as string;
    await refuses(() => as(U.custA, (q) => q(`select public.form_template_save_draft($1, 'Radio check', '', 'Safety', '{"fields":[{"key":"a","label":"A","type":"text"}]}'::jsonb)`, [g])), /Not authorised/);
    await refuses(() => as(U.custA, (q) => q(`select public.form_template_publish($1)`, [g])), /Not authorised/);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.form_templates_list($1)`, [facA])), /permission denied/);
    await refuses(() => withRole(db, "service_role", null, (tx) => tx.query(`select public.form_template_publish($1)`, [g])), /permission denied/);
    for (const t of ["form_templates", "form_template_versions", "form_template_events"]) {
      await refuses(() => as(U.custA, (q) => q(`select * from public.${t}`)), /permission denied/);
    }
  });
});

describe("versions", () => {
  it("draft, publish, edit again, publish again: older versions are frozen and retired", async () => {
    const id = await create(U.custA, facA, "Versioned");
    expect((await as(U.custA, (q) => q(`select public.form_template_publish($1) as v`, [id])))[0]!.v).toBe(1);
    await refuses(() => as(U.custA, (q) => q(`select public.form_template_publish($1)`, [id])), /no draft/);
    const v2 = await as(U.custA, (q) => q(`select public.form_template_save_draft($1, 'Versioned', '', 'General', $2::jsonb) as v`, [id, def([text("a"), text("b")])]));
    expect(v2[0]!.v).toBe(2);
    // saving again keeps editing the same draft
    expect((await as(U.custA, (q) => q(`select public.form_template_save_draft($1, 'Versioned', '', 'General', $2::jsonb) as v`, [id, def([text("a"), text("b"), text("c")])])))[0]!.v).toBe(2);
    expect((await as(U.custA, (q) => q(`select public.form_template_publish($1) as v`, [id])))[0]!.v).toBe(2);
    const rows = (await db.query<Row>(`select version, status from public.form_template_versions where template_id = $1 order by version`, [id])).rows;
    expect(rows).toEqual([{ version: 1, status: "retired" }, { version: 2, status: "published" }]);
  });
  it("a published or retired version cannot be edited or deleted, even directly", async () => {
    const id = await create(U.custA, facA, "Frozen");
    await as(U.custA, (q) => q(`select public.form_template_publish($1)`, [id]));
    await refuses(() => db.query(`update public.form_template_versions set definition = '{"fields":[]}' where template_id = $1`, [id]), /cannot be changed/);
    await refuses(() => db.query(`delete from public.form_template_versions where template_id = $1`, [id]), /cannot be deleted/);
    await as(U.custA, (q) => q(`select public.form_template_save_draft($1, 'Frozen', '', 'General', $2::jsonb)`, [id, def([text("z")])]));
    await as(U.custA, (q) => q(`select public.form_template_publish($1)`, [id]));
    await refuses(() => db.query(`update public.form_template_versions set definition = '{"fields":[]}' where template_id = $1 and version = 1`, [id]), /cannot be changed/);
    await refuses(() => db.query(`update public.form_template_versions set status = 'published' where template_id = $1 and version = 1`, [id]), /cannot be changed/);
  });
  it("an invalid form is refused on save and on create, with a plain sentence", async () => {
    await refuses(() => create(U.custA, facA, "Broken", def([{ key: "a", label: "A", type: "photo" }])), /unknown type/);
    const id = await create(U.custA, facA, "Fine at first");
    await refuses(() => as(U.custA, (q) => q(`select public.form_template_save_draft($1, 'Fine at first', '', 'General', '{"fields":"no"}'::jsonb)`, [id])), /list of fields/);
  });
  it("two drafts or two published versions cannot exist at once", async () => {
    const id = await create(U.custA, facA, "One at a time");
    await refuses(() => db.query(`insert into public.form_template_versions (template_id, version, status, definition) values ($1, 2, 'draft', '{"fields":[]}')`, [id]), /duplicate key/);
  });
});

describe("preview, copy, archive and the history", () => {
  it("preview shows what is wrong with answers and works on a draft and a published version", async () => {
    const id = await create(U.custA, facA, "Previewed", def([{ key: "ok", label: "OK?", type: "yes_no", required: true }]));
    const r = (await as(U.custA, (q) => q(`select public.form_template_preview($1, 1, '{}'::jsonb) as r`, [id])))[0]!.r as { problem: string };
    expect(r.problem).toMatch(/required/);
    const r2 = (await as(U.custA, (q) => q(`select public.form_template_preview($1, 1, '{"ok": true}'::jsonb) as r`, [id])))[0]!.r as { problem: string | null };
    expect(r2.problem).toBeNull();
    await refuses(() => as(U.custA, (q) => q(`select public.form_template_preview($1, 9, '{}'::jsonb)`, [id])), /Unknown template version/);
  });
  it("a viewer sees published versions only (never a draft)", async () => {
    const id = await create(U.custA, facA, "Drafty");
    const g = (await as(U.viewer, (q) => q(`select public.form_template_get($1) as r`, [id])))[0]!.r as { can_edit: boolean; versions: unknown[] };
    expect(g.can_edit).toBe(false);
    expect(g.versions).toHaveLength(0);
    await refuses(() => as(U.viewer, (q) => q(`select public.form_template_preview($1, 1, '{}'::jsonb)`, [id])), /Unknown template version/);
  });
  it("copy a starter template into a facility as a draft; copies stay inside the organisation", async () => {
    const g = (await db.query<Row>(`select id from public.form_templates where name = 'Key count'`)).rows[0]!.id as string;
    const copy = (await as(U.custA, (q) => q(`select public.form_template_copy($1, $2, 'Our key count') as id`, [g, facA])))[0]!.id as string;
    const got = (await as(U.custA, (q) => q(`select public.form_template_get($1) as r`, [copy])))[0]!.r as { versions: { status: string }[]; global: boolean };
    expect(got.global).toBe(false);
    expect(got.versions[0]!.status).toBe("draft");
    const mine = await create(U.custA, facA, "A private one");
    await refuses(() => as(U.custB, (q) => q(`select public.form_template_copy($1, $2, 'Stolen')`, [mine, facB])), /Not authorised/);
    await refuses(() => as(U.custA, (q) => q(`select public.form_template_copy($1, $2, 'Elsewhere')`, [g, facB])), /Not authorised/);
  });
  it("archive and restore, with the history kept and append-only", async () => {
    const id = await create(U.custA, facA, "To archive");
    await as(U.custA, (q) => q(`select public.form_template_set_archived($1, true)`, [id]));
    await refuses(() => as(U.custA, (q) => q(`select public.form_template_publish($1)`, [id])), /archived/);
    await refuses(() => as(U.custA, (q) => q(`select public.form_template_set_archived($1, true)`, [id])), /already archived/);
    await as(U.custA, (q) => q(`select public.form_template_set_archived($1, false)`, [id]));
    const ev = (await db.query<Row>(`select action from public.form_template_events where template_id = $1 order by id`, [id])).rows.map((r) => r.action);
    expect(ev).toEqual(["created", "archived", "restored"]);
    await refuses(() => db.query(`update public.form_template_events set action = 'published' where template_id = $1`, [id]), /append-only/);
    await refuses(() => db.query(`delete from public.form_template_events where template_id = $1`, [id]), /append-only/);
  });
  it("a facility is limited to 50 templates", async () => {
    await db.query(`insert into public.form_templates (org_id, facility_id, kind, category, name) select f.org_id, f.id, 'task', 'Bulk', 'Bulk ' || g from public.facilities f, generate_series(1, 50) g where f.id = $1`, [facB]);
    await refuses(() => create(U.custB, facB, "One too many"), /up to 50 templates/);
  });
});

describe("plan check for the page", () => {
  it("says whether the facility's plan includes custom forms", async () => {
    expect((await as(U.custA, (q) => q(`select public.form_templates_available($1) as r`, [facA])))[0]!.r).toBe(true);
    expect((await as(U.plain, (q) => q(`select public.form_templates_available($1) as r`, [facPlain])))[0]!.r).toBe(false);
    await refuses(() => as(U.custB, (q) => q(`select public.form_templates_available($1)`, [facA])), /Not authorised/);
  });
});
