import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

/**
 * Deleting and exporting a customer must cover EVERY table that holds that customer's data, including tables added by later features.
 * (11 Dec 2026: 29 later tables were missing, so deleting a customer who had used them failed, and none of them was exported.)
 *
 * Part 1 is a guard: it reads the real schema, so adding a table with an org_id column fails this test until the table is added to
 * delete_organisation and export_organisation, or is listed below with a reason.
 * Part 2 puts a row in every such table for two organisations, deletes one, and checks that nothing of it is left and nothing of the other changed.
 */

let db: PGlite;
let f: Fixtures;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); });
afterAll(async () => { await db.close(); });

/** Kept when a customer is deleted: the platform's own record that it happened. */
const KEPT_ON_DELETE = new Set(["platform_audit_log"]);
/** Not part of the customer's own export, with the reason. */
const NOT_EXPORTED: Record<string, string> = {
  platform_audit_log: "platform's own record",
  org_support_notes: "internal platform notes about the customer",
  owner_notices: "internal queue for the platform owner",
  staff_passkey_sessions: "short-lived sign-in sessions (hashes only)",
  staff_passkey_challenges: "one-off sign-in challenges",
  billing_locks: "a short-lived lock held while a payment call is in flight",
  billing_events: "payment provider event log (the payments themselves are exported)",
  billing_checkouts: "payment provider checkout sessions",
  notification_outbox: "queued e-mails, kept separately",
  org_billing: "billing state held with the payment provider",
  facility_entitlements: "derived from the plan",
  entitlement_grants: "platform-granted access",
  facility_grants: "access settings, exported as memberships",
  pin_attempts: "security counters",
};

type Row = Record<string, unknown>;
const q = async <T = Row>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows;

async function orgTables(): Promise<string[]> {
  return (await q<{ table_name: string }>(`select c.table_name from information_schema.columns c join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'org_id' order by 1`)).map((r) => r.table_name);
}

/** Tables that belong to a customer through a parent (no org_id column of their own), for example form template versions. */
async function dependentTables(orgScoped: string[]): Promise<string[]> {
  const rows = await q<{ child: string }>(`select distinct c.conrelid::regclass::text as child
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname = 'public' and c.confrelid::regclass::text = any ($1)
      and c.confdeltype in ('a', 'r')   -- a cascading link is removed with its parent
      and not exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = c.conrelid::regclass::text and k.column_name = 'org_id')
    order by 1`, [orgScoped]);
  return rows.map((r) => r.child);
}

const functionText = async (name: string) => (await q<{ d: string }>(`select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [name]))[0]!.d;

describe("the guard: every table that holds customer data is deleted and exported", () => {
  it("delete_organisation removes every table with an org_id column, and every table that depends on one", async () => {
    const def = await functionText("delete_organisation");
    const tables = await orgTables();
    const missing = [...tables, ...(await dependentTables(tables))].filter((t) => !KEPT_ON_DELETE.has(t) && !def.includes(`public.${t}`));
    expect(missing, `Add these to delete_organisation (children before parents), or to KEPT_ON_DELETE with a reason: ${missing.join(", ")}`).toEqual([]);
  });

  it("export_organisation includes every table that holds customer data, except those listed with a reason", async () => {
    const def = await functionText("export_organisation");
    const tables = await orgTables();
    const missing = [...tables, ...(await dependentTables(tables))].filter((t) => !(t in NOT_EXPORTED) && !def.includes(`'${t}'`) && !def.includes(`public.${t}`));
    expect(missing, `Add these to export_organisation, or to NOT_EXPORTED with a reason: ${missing.join(", ")}`).toEqual([]);
  });

  it("every exception listed here is a real table (so the list cannot rot)", async () => {
    const tables = new Set((await q<{ table_name: string }>(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)).map((r) => r.table_name));
    for (const t of [...KEPT_ON_DELETE, ...Object.keys(NOT_EXPORTED)]) expect(tables.has(t), `${t} no longer exists`).toBe(true);
  });
});

// --------------------------------------------------------------------------------------------- filling every table

interface Col { column_name: string; type: string; required: boolean }
interface Fk { cols: string[]; refTable: string; refCols: string[] }

async function columns(table: string): Promise<Col[]> {
  return q<Col>(`select a.attname as column_name, format_type(a.atttypid, a.atttypmod) as type,
        (a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '') as required
      from pg_attribute a where a.attrelid = ('public.' || $1)::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`, [table]);
}
async function fks(table: string): Promise<Fk[]> {
  return q<Fk>(`select
        (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as cols,
        cl.relname::text as "refTable",
        (select array_agg(a.attname::text order by k.ord) from unnest(c.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as "refCols"
      from pg_constraint c join pg_class cl on cl.oid = c.confrelid
     where c.contype = 'f' and c.conrelid = ('public.' || $1)::regclass`, [table]);
}

/** Values for columns whose meaning is constrained (a check list, a shape). Only needed where a plain default value is refused. */
const hex64 = "a".repeat(64);
const soon = () => new Date(Date.now() + 30_000).toISOString();
const OVERRIDES: Record<string, (o: Fixtures["a"]) => Record<string, unknown>> = {
  maintenance_plans: () => ({ plan_type: "inspection", title: "Check kit", interval_days: 30, checklist: "[]" }),
  task_schedules: () => ({ mode: "shift", shift_name: "AM", title: "Check kit", days_of_week: "{1,2,3,4,5,6,7}" }),
  task_occurrences: () => ({ starts_at: "2026-12-01T00:00:00Z", due_at: "2026-12-01T08:00:00Z", occurrence_key: "occ-12345", status: "open", claimed_by: null, claimed_at: null, claim_expires_at: null }),
  task_events: () => ({ kind: "created" }),
  inspection_sessions: () => ({ token_hash: hex64 }),
  inspection_runs: () => ({ outcome: "pass", duration_seconds: 5, answers: "{}" }),
  inspection_evidence: () => ({ storage_path: `${"1".repeat(36)}/${"2".repeat(36)}/${"3".repeat(36)}/${"4".repeat(36)}.jpg`, sha256: hex64, bytes: 100 }),
  inspection_flags: () => ({ kind: "too_fast", detail: "x" }),
  inspection_verifications: () => ({ decision: "verified" }),
  handover_confirmations: (o) => ({ staff_id: o.staff[0]!.id, side: "outgoing" }),
  handover_escalations: () => ({ kind: "reminder" }),
  plan_changes: () => ({ direction: "upgrade", source: "in_app" }),
  plan_change_requests: () => ({ interval: "monthly" }),
  upgrade_requests: () => ({ kind: "limit" }),
  asset_holds: (o) => ({ asset_id: o.assets[0]!.id, reason: "Cracked screen", severity: "minor", status: "open" }),
  dock_controllers: () => ({ secret_hash: hex64, label: "Dock one" }),
  equipment_reservations: () => ({ policy: "temporary", idempotency_key: "idem-12345", expires_at: new Date(Date.now() + 86_400_000).toISOString() }),
  dock_unlock_commands: () => ({ issued_at: new Date(Date.now() - 1000).toISOString(), expires_at: soon() }),
  staff_passkeys: () => ({ credential_id: "A".repeat(24), public_key: "B".repeat(24), user_handle: "C".repeat(30), label: "Phone", device_type: "singleDevice", transports: "{}", sign_count: 0 }),
  staff_passkey_events: () => ({ type: "registered" }),
  staff_passkey_sessions: () => ({ token_hash: hex64 }),
  staff_passkey_challenges: () => ({ challenge: "D".repeat(43), purpose: "register" }),
  form_templates: () => ({ category: "general", name: "Template one", description: "x", kind: "task" }),
  form_template_versions: () => ({ status: "published", version: 1, definition: "{}" }),
  form_template_events: () => ({ action: "created" }),
  billing_payments: () => ({ currency: "aud", kind: "payment", amount_cents: 100, provider_event_id: "evt_x" }),
  org_feature_overrides: () => ({ mode: "allow", reason: "testing it" }),
  org_support_notes: () => ({ note: "a support note" }),
  entitlement_grants: () => ({ kind: "extra_assets", amount: 5, reason: "testing it", expires_at: new Date(Date.now() + 86_400_000).toISOString() }),
  promotions: () => ({ code: "TEST-CODE1", name: "Test promo", reason: "testing it", kind: "percent", percent_off: 10, duration: "once", applies_to: "both", status: "pending" }),
};

function plain(type: string): string | null {
  if (type === "uuid") return null;
  if (/^(text|character|citext)/.test(type)) return "x";
  if (/^(integer|smallint|bigint|numeric|real|double)/.test(type)) return "1";
  if (type === "boolean") return "false";
  if (/^timestamp/.test(type)) return new Date().toISOString();
  if (type === "date") return "2026-12-01";
  if (type === "time without time zone") return "09:00";
  if (type === "jsonb" || type === "json") return "{}";
  if (type === "interval") return "1 hour";
  if (type === "bytea") return "\\x00";
  if (type.endsWith("[]")) return "{}";
  return null;
}

async function enumFirst(type: string): Promise<string | null> {
  const r = await q<{ l: string }>(`select e.enumlabel l from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = $1 order by e.enumsortorder limit 1`, [type]);
  return r[0]?.l ?? null;
}

const populated = new Map<string, Set<string>>();   // org id -> tables that received a row
const skipped = new Map<string, string>();           // table -> why

async function resolveGroup(fk: Fk, org: Fixtures["a"], orgTablesSet: Set<string>): Promise<Record<string, unknown> | null> {
  const list = fk.refCols.map((c) => `"${c}"`).join(", ");
  let rows: Row[];
  if (fk.refTable === "organizations") rows = await q(`select ${list} from public.organizations where id = $1`, [org.orgId]);
  else if (fk.refTable === "facilities") rows = await q(`select ${list} from public.facilities where id = $1`, [org.facilityId]);
  else if (fk.refTable === "users") return Object.fromEntries(fk.cols.map((c) => [c, org.userId]));
  else if (orgTablesSet.has(fk.refTable)) rows = await q(`select ${list} from public."${fk.refTable}" where org_id = $1 limit 1`, [org.orgId]);
  else rows = await q(`select ${list} from public."${fk.refTable}" limit 1`);
  if (!rows[0]) return null;
  return Object.fromEntries(fk.cols.map((c, i) => [c, rows[0]![fk.refCols[i]!]]));
}

async function fillTable(table: string, org: Fixtures["a"], orgTablesSet: Set<string>): Promise<boolean> {
  const cols = await columns(table);
  const groups = await fks(table);
  const groupOf = new Map<string, Fk>();
  for (const g of groups) for (const c of g.cols) groupOf.set(c, g);
  const resolved = new Map<Fk, Record<string, unknown> | null>();
  const names: string[] = [];
  const params: unknown[] = [];
  const casts: string[] = [];
  for (const c of cols) {
    const fk = groupOf.get(c.column_name);
    const override = OVERRIDES[table]?.(org)[c.column_name];
    let value: unknown;
    if (override !== undefined) value = override;
    else if (c.column_name === "org_id") value = org.orgId;
    else if (fk) {
      const needed = fk.cols.some((x) => cols.find((k) => k.column_name === x)?.required) || c.column_name === "facility_id";
      if (!needed) continue;                                                   // optional links stay empty
      if (!resolved.has(fk)) resolved.set(fk, await resolveGroup(fk, org, orgTablesSet));
      const g = resolved.get(fk);
      if (!g) { skipped.set(table, `needs a ${fk.refTable} row first`); return false; }
      value = g[c.column_name];
    } else if (c.column_name === "facility_id") value = org.facilityId;
    else if (!c.required) continue;
    else if (c.type === "uuid") value = (await q<{ u: string }>(`select gen_random_uuid()::text u`))[0]!.u;
    else {
      const p = plain(c.type);
      if (p !== null) value = p;
      else {
        const label = await enumFirst(c.type);
        if (label === null) { skipped.set(table, `no value for ${c.column_name} (${c.type})`); return false; }
        value = label;
      }
    }
    names.push(`"${c.column_name}"`);
    params.push(typeof value === "object" && value !== null ? JSON.stringify(value) : value);
    casts.push(`$${params.length}::${c.type}`);
  }
  try {
    await db.query("begin");
    await db.query(`insert into public."${table}" (${names.join(", ")}) values (${casts.join(", ")})`, params);
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    skipped.set(table, (e as Error).message.slice(0, 200));
    return false;
  }
  return true;
}

async function fillOrganisation(org: Fixtures["a"]) {
  const all = await orgTables();
  const set = new Set(all);
  const done = new Set<string>();
  const extra = ["form_template_versions", "form_template_events"];
  for (let pass = 0; pass < 8; pass++) {
    for (const t of [...all, ...extra]) {
      if (done.has(t) || t === "platform_audit_log") continue;
      if ((await q(`select 1 from public."${t}" ${set.has(t) ? "where org_id = $1" : "where template_id in (select id from public.form_templates where org_id = $1)"} limit 1`, [org.orgId])).length) { done.add(t); continue; }
      if (await fillTable(t, org, set)) { done.add(t); skipped.delete(t); }
    }
  }
  populated.set(org.orgId, done);
}

/** Tables the test must be able to fill, so the check is never "passes because nothing was there". */
const MUST_FILL = [
  "task_schedules", "task_occurrences", "task_completions", "task_events",
  "inspection_sessions", "inspection_runs", "inspection_evidence", "inspection_flags", "inspection_verifications",
  "shift_handovers", "handover_confirmations", "handover_escalations",
  "plan_changes", "plan_change_requests", "upgrade_requests",
  "asset_holds", "dock_controllers", "dock_unlock_commands",
  "staff_passkeys", "staff_passkey_events", "staff_passkey_sessions", "staff_passkey_challenges",
  "form_templates", "form_template_versions", "form_template_events",
  "billing_payments", "org_feature_overrides", "org_support_notes", "promotions", "promotion_redemptions", "entitlement_grants",
];

describe("deleting a fully used customer", () => {
  it("fills every table that holds customer data, for two organisations", async () => {
    await fillOrganisation(f.a);
    await fillOrganisation(f.b);
    const a = populated.get(f.a.orgId)!;
    const notFilled = MUST_FILL.filter((t) => !a.has(t));
    const everything = [...skipped.entries()].filter(([t]) => !a.has(t)).map(([t, why]) => `${t}: ${why}`);
    expect(notFilled, `could not put a row in these tables. Everything not filled: ${everything.join(" | ")}`).toEqual([]);
  });

  it("exports the new data without any secret or credential", async () => {
    const doc = (await q<{ d: Row }>(`select public.export_organisation($1) as d`, [f.a.orgId]))[0]!.d as Record<string, unknown[]>;
    for (const t of ["task_schedules", "inspection_runs", "shift_handovers", "plan_changes", "upgrade_requests", "staff_passkeys", "form_templates", "asset_holds"]) {
      expect(Array.isArray(doc[t]) && doc[t]!.length, `${t} missing from the export`).toBeGreaterThan(0);
    }
    const text = JSON.stringify(doc);
    for (const k of ["token_hash", "pin_hash", "credential_id", "public_key", "user_handle", "storage_path", "idempotency_key"]) expect(text).not.toContain(`"${k}"`);
    expect(text).not.toContain(f.b.orgId);
  });

  it("deletes it completely, leaves another customer untouched, and keeps the platform's own record", async () => {
    const all = (await orgTables()).filter((t) => t !== "platform_audit_log");
    const countsOfB = async () => Object.fromEntries(await Promise.all(all.map(async (t) => [t, Number((await q<{ n: string }>(`select count(*) n from public."${t}" where org_id = $1`, [f.b.orgId]))[0]!.n)] as const)));
    const beforeB = await countsOfB();
    const res = (await q<{ r: Record<string, number> }>(`select public.delete_organisation($1, $2) as r`, [f.a.orgId, "Org A"]))[0]!.r;
    expect(res.assets).toBeGreaterThan(0);
    const left: string[] = [];
    for (const t of all) if (Number((await q<{ n: string }>(`select count(*) n from public."${t}" where org_id = $1`, [f.a.orgId]))[0]!.n) > 0) left.push(t);
    expect(left, "rows left behind").toEqual([]);
    expect(Number((await q<{ n: string }>(`select count(*) n from public.form_template_versions where template_id in (select id from public.form_templates where org_id = $1)`, [f.a.orgId]))[0]!.n)).toBe(0);
    expect(await countsOfB()).toEqual(beforeB);
    expect(Number((await q<{ n: string }>(`select count(*) n from public.platform_audit_log where action = 'org_deleted' and detail = $1`, [f.a.orgId]))[0]!.n)).toBe(1);
  });

  it("the exception stays closed: other customers' history still cannot be deleted, edited or emptied", async () => {
    const guarded = ["inspection_runs", "task_events", "task_completions", "asset_holds", "staff_passkey_events", "entitlement_grants", "inspection_flags", "org_feature_overrides", "billing_payments"];
    for (const t of guarded) {
      if (!populated.get(f.b.orgId)!.has(t)) continue;
      await expect(db.query(`delete from public."${t}" where org_id = $1`, [f.b.orgId]), `${t} must refuse a delete`).rejects.toThrow();
      // naming some other organisation opens nothing
      await db.query(`select set_config('assettap.org_delete', $1, false)`, [f.a.orgId]);
      await expect(db.query(`delete from public."${t}" where org_id = $1`, [f.b.orgId]), `${t} must refuse while another organisation is named`).rejects.toThrow();
      await db.query(`select set_config('assettap.org_delete', '', false)`);
    }
    await expect(db.query(`truncate public.inspection_runs`)).rejects.toThrow();
    await expect(db.query(`truncate public.task_events`)).rejects.toThrow();
  });

  it("is still service role only", async () => {
    await expect(withRole(db, "authenticated", f.b.userId, (tx) => tx.query(`select public.delete_organisation($1, 'x')`, [f.b.orgId]))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "authenticated", f.b.userId, (tx) => tx.query(`select public.export_organisation($1)`, [f.b.orgId]))).rejects.toThrow(/permission denied/);
  });
});
