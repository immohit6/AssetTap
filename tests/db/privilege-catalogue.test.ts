/**
 * Stage 6: a catalogue-wide audit of the database as the three app roles see it, run against the real migrations.
 * New tables and functions are covered automatically: nothing here lists them by name, except the short allow-lists below, each of which is a decision.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb } from "./helpers";

let db: PGlite;
beforeAll(async () => { db = await createDb(); });
afterAll(async () => { await db.close(); });

const rows = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows;

describe("every public table", () => {
  it("has row-level security switched on", async () => {
    const r = await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(r.map((x) => x.relname)).toEqual([]);
  });
  it("cannot be written to directly by anonymous, signed-in or service roles", async () => {
    const r = await rows(`select c.relname, r.rolname from pg_class c join pg_namespace n on n.oid = c.relnamespace, pg_roles r
      where n.nspname = 'public' and c.relkind = 'r' and r.rolname in ('anon', 'authenticated', 'service_role')
        and (has_table_privilege(r.rolname, c.oid, 'insert') or has_table_privilege(r.rolname, c.oid, 'update') or has_table_privilege(r.rolname, c.oid, 'delete') or has_table_privilege(r.rolname, c.oid, 'truncate'))`);
    expect(r).toEqual([]);
  });
  it("cannot be read directly by anonymous visitors", async () => {
    const r = await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v') and has_table_privilege('anon', c.oid, 'select')`);
    expect(r.map((x) => x.relname)).toEqual([]);
  });
  it("the tables signed-in users may read directly are a short, known list (row-level security still applies)", async () => {
    const r = (await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v') and has_table_privilege('authenticated', c.oid, 'select') order by 1`)).map((x) => x.relname);
    for (const forbidden of ["platform_admins", "platform_audit_log", "notification_outbox", "org_support_notes", "org_feature_overrides", "billing_events", "billing_payments", "job_runs", "entitlement_grants", "staff_credentials"]) expect(r).not.toContain(forbidden);
  });
});

describe("every public view", () => {
  it("runs with the reader's own rights (security_invoker), so no view can skip row-level security", async () => {
    const r = await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'v' and not coalesce('security_invoker=true' = any(c.reloptions), false)`);
    expect(r.map((x) => x.relname)).toEqual([]);
  });
});

describe("every public function", () => {
  it("that runs with elevated rights pins its search path", async () => {
    const r = await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))`);
    expect(r.map((x) => x.proname)).toEqual([]);
  });
  it("is not callable by anonymous visitors (the allow-list is the public sign-in and label lookups)", async () => {
    const r = (await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute') order by 1`)).map((x) => x.proname);
    expect(r).toEqual([]);
  });
  it("staff-action and billing functions are for the server role only, never for signed-in browsers", async () => {
    const r = (await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
       and has_function_privilege('authenticated', p.oid, 'execute') and has_function_privilege('service_role', p.oid, 'execute') order by 1`)).map((x) => x.proname);
    expect(r).toEqual(["get_plan_catalogue"]);   // each function is for one audience (managers' browsers, or the server); the only exception is the public plan list, which holds nothing private
  });
  it("every platform_* function refuses a caller who is not platform staff", async () => {
    const fns = await rows(`select p.oid::regprocedure::text as sig, p.proname, p.pronargs from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'platform\\_%' and p.proname not in ('platform_me', 'platform_note_refused_signin') and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
    expect(fns.length).toBeGreaterThan(20);
    const bad: string[] = [];
    for (const f of fns) {
      const args = await rows(`select unnest(coalesce(proargtypes::oid[], '{}'))::regtype::text as t from pg_proc where oid = '${f.sig}'::regprocedure`);
      const values = args.map((a) => ({ uuid: `'00000000-0000-0000-0000-000000000000'::uuid`, text: `''`, boolean: `false`, integer: `1`, date: `current_date`, "timestamp with time zone": `now()`, jsonb: `'{}'::jsonb`, "uuid[]": `null::uuid[]`, "text[]": `null::text[]`, bigint: `1`, numeric: `1`, "integer[]": `null::integer[]` } as Record<string, string>)[String(a.t)] ?? "null");
      try {
        await db.transaction(async (tx) => {
          await tx.query(`select set_config('request.jwt.claims', '{"sub":"99999999-0000-4000-8000-000000000099","aal":"aal2"}', true)`);
          await tx.exec(`set local role authenticated`);
          await tx.query(`select public.${f.proname}(${values.join(", ")})`);
        });
        bad.push(`${f.sig} ran for a non-operator`);
      } catch (e) { if (!/Not authorised|permission denied|not found|Unknown/i.test(String((e as Error).message))) bad.push(`${f.sig}: ${(e as Error).message.slice(0, 80)}`); }
    }
    expect(bad).toEqual([]);
  });
});
