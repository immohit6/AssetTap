import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, makeKiosk, newKey, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
let kioskB: string;

beforeAll(async () => {
  db = await createDb();
  f = await buildFixtures(db);
  kioskB = await makeKiosk(db, f.b);
  await makeKiosk(db, f.a, "1");
  const ra = await act(db, { action: "collect", pin: f.a.staff[0]!.pin, facilityId: f.a.facilityId, qr: f.a.assets[0]!.qr });
  expect(ra.ok).toBe(true);
  // give org B some custody + events so there is real data to (fail to) read
  const r = await act(db, { action: "collect", pin: f.b.staff[0]!.pin, facilityId: f.b.facilityId, qr: f.b.assets[0]!.qr });
  expect(r.ok).toBe(true);
});
afterAll(async () => { await db.close(); });

const TABLES = ["organizations", "facilities", "memberships", "assets", "custody", "asset_events", "kiosks", "staff"];

describe("1. Manager A cannot read or write anything in Org B", () => {
  it("reads: every table and view returns only Org A rows", async () => {
    await withRole(db, "authenticated", f.a.userId, async (tx) => {
      const checks: [string, string][] = [
        ["organizations", "id"], ["facilities", "org_id"], ["memberships", "org_id"], ["assets", "org_id"],
        ["custody", "org_id"], ["asset_events", "org_id"], ["kiosks", "org_id"], ["staff", "org_id"],
        ["asset_board", "org_id"], ["event_log", "org_id"],
      ];
      for (const [table, col] of checks) {
        const b = await tx.query<{ n: string }>(`select count(*)::int as n from public.${table} where ${col} = $1`, [f.b.orgId]);
        expect(b.rows[0]!.n, `${table} leaks Org B rows`).toBe(0);
        const a = await tx.query<{ n: string }>(`select count(*)::int as n from public.${table} where ${col} = $1`, [f.a.orgId]);
        expect(a.rows[0]!.n, `${table} should show Org A rows`).toBeGreaterThan(0);
      }
    });
  });

  it("B's data does exist (so the zero counts above are meaningful)", async () => {
    for (const t of ["assets", "staff", "asset_events", "custody", "kiosks"]) {
      const r = await db.query<{ n: number }>(`select count(*)::int as n from public.${t} where org_id = $1`, [f.b.orgId]);
      expect(r.rows[0]!.n, t).toBeGreaterThan(0);
    }
  });

  it("direct writes to every table are denied", async () => {
    const stmts = [
      `insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ('${f.b.orgId}', '${f.b.facilityId}', 'x', 'ZZZZZZ', '${"z".repeat(40)}')`,
      `update public.assets set name = 'hacked' where org_id = '${f.b.orgId}'`,
      `delete from public.assets where org_id = '${f.b.orgId}'`,
      `update public.staff set active = false where org_id = '${f.b.orgId}'`,
      `insert into public.custody (org_id, facility_id, asset_id, staff_id) values ('${f.b.orgId}','${f.b.facilityId}','${f.b.assets[1]!.id}','${f.b.staff[0]!.id}')`,
      `update public.custody set returned_at = now() where org_id = '${f.b.orgId}'`,
      `insert into public.asset_events (org_id, facility_id, asset_id, type) values ('${f.b.orgId}','${f.b.facilityId}','${f.b.assets[1]!.id}','created')`,
      `update public.kiosks set revoked_at = now() where org_id = '${f.b.orgId}'`,
      `insert into public.memberships (user_id, org_id, role) values ('${f.a.userId}', '${f.b.orgId}', 'owner')`,
      `update public.facilities set overdue_hours = 1 where org_id = '${f.b.orgId}'`,
      `insert into public.pin_attempts (facility_id, source_key, success) values ('${f.b.facilityId}', 'x', true)`,
    ];
    for (const sql of stmts) {
      await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/i);
    }
  });

  it("cannot read secret columns even in its own org (pin_hash, kiosk token hashes)", async () => {
    for (const sql of [
      `select pin_hash from public.staff`, `select * from public.staff`,
      `select token_hash from public.kiosks`, `select enrol_token_hash from public.kiosks`,
    ]) {
      await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/i);
    }
  });

  it("every manager function rejects Org B targets and leaves B's data unchanged", async () => {
    const calls: [string, unknown[]][] = [
      [`select public.create_asset($1, 'Intruder')`, [f.b.facilityId]],
      [`select public.update_asset($1, 'Renamed')`, [f.b.assets[0]!.id]],
      [`select public.manager_asset_action($1, 'retire')`, [f.b.assets[0]!.id]],
      [`select public.manager_asset_action($1, 'force_return')`, [f.b.assets[0]!.id]],
      [`select public.manager_asset_action($1, 'rotate_qr')`, [f.b.assets[1]!.id]],
      [`select public.create_staff($1, 'Intruder', 'intruder-1', $2)`, [f.b.facilityId, "a".repeat(64)]],
      [`select public.issue_setup_code($1, null, $2)`, [f.b.staff[0]!.id, "a".repeat(64)]],
      [`select public.unlock_staff($1)`, [f.b.staff[0]!.id]],
      [`select public.set_staff_active($1, false)`, [f.b.staff[0]!.id]],
      [`select public.create_kiosk($1, 'Evil', $2)`, [f.b.facilityId, "b".repeat(64)]],
      [`select public.revoke_kiosk($1)`, [kioskB]],
      [`select public.reissue_kiosk_enrolment($1, $2)`, [kioskB, "c".repeat(64)]],
    ];
    for (const [sql, params] of calls) {
      await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(sql, params)), sql).rejects.toThrow(/Not authorised/);
    }
    const names = await db.query<{ name: string; status: string }>(`select name, status from public.assets where org_id = $1 order by name`, [f.b.orgId]);
    expect(names.rows.map((r) => r.name)).toEqual(["Key B", "Phone B", "Radio B"]);
    expect(names.rows.find((r) => r.name === "Phone B")!.status).toBe("checked_out");
    const k = await db.query<{ revoked_at: string | null }>(`select revoked_at from public.kiosks where id = $1`, [kioskB]);
    expect(k.rows[0]!.revoked_at).toBeNull();
  });

  it("a user with no membership sees nothing and cannot call manager functions", async () => {
    const stranger = "cccccccc-0000-4000-8000-00000000000c";
    await db.query(`insert into auth.users (id, email) values ($1, 'c@example.test')`, [stranger]);
    await withRole(db, "authenticated", stranger, async (tx) => {
      for (const t of TABLES) {
        const r = await tx.query<{ n: number }>(`select count(*)::int as n from public.${t}`);
        expect(r.rows[0]!.n, t).toBe(0);
      }
    });
    await expect(withRole(db, "authenticated", stranger, (tx) => tx.query(`select public.create_asset($1, 'x')`, [f.a.facilityId])))
      .rejects.toThrow(/Not authorised/);
  });

  it("a user can only create one organisation", async () => {
    await expect(withRole(db, "authenticated", f.a.userId, (tx) =>
      tx.query(`select public.create_organization_with_facility('Second', 'Second site')`))).rejects.toThrow(/already belong/);
  });
});

describe("2. Anonymous users cannot read anything", () => {
  it("anon cannot select from any table or view", async () => {
    const rels = await db.query<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r','v')`);
    expect(rels.rows.length).toBeGreaterThanOrEqual(11);
    for (const { relname } of rels.rows) {
      await expect(withRole(db, "anon", null, (tx) => tx.query(`select * from public.${relname} limit 1`)), relname)
        .rejects.toThrow(/permission denied/i);
    }
  });

  it("anon cannot execute any public function", async () => {
    const fns = await db.query<{ sig: string }>(
      `select p.oid::regprocedure::text as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prokind = 'f'`);
    expect(fns.rows.length).toBeGreaterThan(10);
    for (const { sig } of fns.rows) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege('anon', $1::regprocedure, 'execute') as ok`, [sig]);
      expect(r.rows[0]!.ok, `anon can execute ${sig}`).toBe(false);
    }
  });

  it("only service_role can run staff actions; managers and anon cannot", async () => {
    const sig = "public.perform_asset_action(text,text,text,text,text,text,uuid,uuid,text,text,text)";
    for (const [role, expected] of [["anon", false], ["authenticated", false], ["service_role", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, sig]);
      expect(r.rows[0]!.ok, role).toBe(expected);
    }
  });

  it("service_role has function access only, no direct table access", async () => {
    for (const t of ["assets", "staff", "asset_events", "custody", "kiosks", "pin_attempts"]) {
      await expect(withRole(db, "service_role", null, (tx) => tx.query(`select * from public.${t} limit 1`)), t)
        .rejects.toThrow(/permission denied/i);
    }
  });

  it("pin_attempts is invisible to managers", async () => {
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select * from public.pin_attempts`)))
      .rejects.toThrow(/permission denied/i);
  });
});

describe("8. asset_events is append-only", () => {
  it("UPDATE and DELETE are denied for every app role", async () => {
    for (const [role, uid] of [["authenticated", f.b.userId], ["authenticated", f.a.userId], ["service_role", null], ["anon", null]] as const) {
      await expect(withRole(db, role, uid, (tx) => tx.query(`update public.asset_events set note = 'tampered'`)), `${role} update`)
        .rejects.toThrow(/permission denied/i);
      await expect(withRole(db, role, uid, (tx) => tx.query(`delete from public.asset_events`)), `${role} delete`)
        .rejects.toThrow(/permission denied/i);
      await expect(withRole(db, role, uid, (tx) => tx.query(`truncate public.asset_events`)), `${role} truncate`)
        .rejects.toThrow(/permission denied/i);
    }
  });

  it("even the table owner is stopped by the trigger", async () => {
    await expect(db.query(`update public.asset_events set note = 'tampered'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.asset_events`)).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.asset_events`)).rejects.toThrow(/append-only/);
  });

  it("history rows are written for manager and staff actions", async () => {
    const r = await db.query<{ type: string }>(`select distinct type from public.asset_events order by type`);
    expect(r.rows.map((x) => x.type)).toEqual(expect.arrayContaining(["created", "collected"]));
    void newKey;
  });
});
