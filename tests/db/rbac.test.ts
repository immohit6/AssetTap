import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { PGlite as PG } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bootstrapSql, buildFixtures, createDb, makeKiosk, withRole, type Fixtures } from "./helpers";
import { randomBytes } from "node:crypto";

let db: PGlite;
let f: Fixtures;
let facB2 = "";            // a second facility in org A
let kioskA = "";
const U = {
  admin: "dddddddd-0000-4000-8000-0000000000a1",
  fmA1: "dddddddd-0000-4000-8000-0000000000a2",   // facility_manager granted facility 1 only
  fmNone: "dddddddd-0000-4000-8000-0000000000a3", // facility_manager with no grants
  viewer1: "dddddddd-0000-4000-8000-0000000000a4",
  viewer2: "dddddddd-0000-4000-8000-0000000000a5", // viewer granted facility 2 only
  stranger: "dddddddd-0000-4000-8000-0000000000a6",
};

async function can(userId: string, sql: string, params: unknown[] = []): Promise<boolean> {
  try {
    await withRole(db, "authenticated", userId, async (tx) => { await tx.query(sql, params); });
    return true;
  } catch (e) {
    if (/Not authorised|permission denied/i.test(String((e as Error).message))) return false;
    throw e;
  }
}

beforeAll(async () => {
  db = await createDb();
  f = await buildFixtures(db);
  kioskA = await makeKiosk(db, f.a);
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  const role = (user: string, r: string) => db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [user, f.a.orgId, r]);
  await role(U.admin, "org_admin"); await role(U.fmA1, "facility_manager"); await role(U.fmNone, "facility_manager");
  await role(U.viewer1, "viewer"); await role(U.viewer2, "viewer");
  facB2 = (await db.query<{ id: string }>(`insert into public.facilities (org_id, name) values ($1, 'Second site') returning id`, [f.a.orgId])).rows[0]!.id;
  await db.query(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, 'Site 2 phone', 'SITE2A', public._new_qr_token())`, [f.a.orgId, facB2]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1,$2,$3), ($4,$2,$3), ($5,$2,$6)`,
    [U.fmA1, f.a.orgId, f.a.facilityId, U.viewer1, U.viewer2, facB2]);
  await db.query(`insert into public.audit_log (org_id, facility_id, actor_user_id, action, detail) values ($1, $2, $3, 'staff_created', 'site 2 note')`, [f.a.orgId, facB2, f.a.userId]);
});
afterAll(async () => { await db.close(); });

describe("permission matrix: manager functions by role", () => {
  const asset = () => f.a.assets[0]!.id;
  const staff = () => f.a.staff[0]!.id;
  const hash = () => randomBytes(32).toString("hex");   // unique per call: only permissions should decide the outcome
  // [label, sql, params builder, roles allowed to run it on facility 1]
  const calls: [string, string, () => unknown[], string[]][] = [
    ["create_asset", `select public.create_asset($1, 'RBAC thing', '')`, () => [f.a.facilityId], ["owner", "admin", "fmA1"]],
    ["update_asset", `select public.update_asset($1, 'Renamed', '')`, () => [asset()], ["owner", "admin", "fmA1"]],
    ["manager_asset_action", `select public.manager_asset_action($1, 'rotate_qr', null)`, () => [asset()], ["owner", "admin", "fmA1"]],
    ["create_staff", `select public.create_staff($1, 'New Person', $2, $3)`, () => [f.a.facilityId, "p" + randomBytes(5).toString("hex"), hash()], ["owner", "admin", "fmA1"]],
    ["issue_setup_code", `select public.issue_setup_code($1, null, $2)`, () => [staff(), hash()], ["owner", "admin", "fmA1"]],
    ["unlock_staff", `select public.unlock_staff($1)`, () => [staff()], ["owner", "admin", "fmA1"]],
    ["set_staff_active", `select public.set_staff_active($1, true)`, () => [staff()], ["owner", "admin", "fmA1"]],
    ["create_staff_bulk", `select public.create_staff_bulk($1, $2::jsonb)`, () => [f.a.facilityId, JSON.stringify([{ employee_ref: "E" + randomBytes(4).toString("hex"), display_name: "Bulk Person", setup_hash: hash() }])], ["owner", "admin", "fmA1"]],
    ["create_kiosk", `select public.create_kiosk($1, 'Tablet X', $2)`, () => [f.a.facilityId, hash()], ["owner", "admin", "fmA1"]],
    ["revoke_kiosk", `select public.revoke_kiosk($1)`, () => [kioskA], ["owner", "admin", "fmA1"]],
    ["clear_pin_lockout", `select public.clear_pin_lockout($1)`, () => [f.a.facilityId], ["owner", "admin", "fmA1"]],
    ["set_facility_rules", `select public.set_facility_rules($1, 'hours', 12, 0, '[]'::jsonb)`, () => [f.a.facilityId], ["owner", "admin", "fmA1"]],
    ["facility_pin_status", `select public.facility_pin_status($1)`, () => [f.a.facilityId], ["owner", "admin", "fmA1", "viewer1"]],
  ];
  const actors: [string, string][] = [
    ["owner", ""], ["admin", U.admin], ["fmA1", U.fmA1], ["fmNone", U.fmNone], ["viewer1", U.viewer1], ["viewer2", U.viewer2], ["stranger", U.stranger],
  ];
  for (const [label, sql, params, allowed] of calls) {
    it(`${label}: only ${allowed.join(", ")} may call it`, async () => {
      const results: Record<string, boolean> = {};
      for (const [name, id] of actors) {
        const userId = name === "owner" ? f.a.userId : id;
        results[name] = await can(userId, sql, params());
      }
      for (const [name] of actors) expect(results[name], `${label} as ${name}`).toBe(allowed.includes(name));
    });
  }

  it("a facility_manager cannot act on a facility they were not granted, even in the same organisation", async () => {
    expect(await can(U.fmA1, `select public.create_asset($1, 'nope', '')`, [facB2])).toBe(false);
    expect(await can(U.viewer2, `select public.create_asset($1, 'nope', '')`, [facB2])).toBe(false);
    expect(await can(U.admin, `select public.create_asset($1, 'ok', '')`, [facB2])).toBe(true);
  });

  it("the other organisation's owner can do nothing here", async () => {
    expect(await can(f.b.userId, `select public.create_asset($1, 'x', '')`, [f.a.facilityId])).toBe(false);
    expect(await can(f.b.userId, `select public.set_member_role($1, $2, 'viewer')`, [f.a.orgId, U.admin])).toBe(false);
  });
});

describe("row-level security follows roles and grants", () => {
  const count = async (userId: string, sql: string) =>
    withRole(db, "authenticated", userId, async (tx) => (await tx.query<{ n: number }>(sql)).rows[0]!.n);

  it("org-wide roles see every facility; scoped roles only the granted ones", async () => {
    const q = `select count(*)::int n from public.facilities`;
    expect(await count(f.a.userId, q)).toBe(2);
    expect(await count(U.admin, q)).toBe(2);
    expect(await count(U.fmA1, q)).toBe(1);
    expect(await count(U.viewer2, q)).toBe(1);
    expect(await count(U.fmNone, q)).toBe(0);
    expect(await count(U.stranger, q)).toBe(0);
  });

  it("assets, staff, events and the board are scoped the same way", async () => {
    for (const t of ["assets", "staff", "asset_events", "kiosks", "asset_board"]) {
      const total = await count(f.a.userId, `select count(*)::int n from public.${t} where org_id = '${f.a.orgId}'`);
      const s1 = await count(U.viewer1, `select count(*)::int n from public.${t} where org_id = '${f.a.orgId}' and facility_id = '${facB2}'`);
      expect(total, t).toBeGreaterThan(0);
      expect(s1, `${t}: viewer1 must not see site 2`).toBe(0);
    }
    expect(await count(U.viewer2, `select count(*)::int n from public.assets where facility_id = '${facB2}'`)).toBe(await count(f.a.userId, `select count(*)::int n from public.assets where facility_id = '${facB2}'`));
    expect(await count(U.viewer2, `select count(*)::int n from public.assets where facility_id = '${f.a.facilityId}'`)).toBe(0);
    expect(await count(U.fmNone, `select count(*)::int n from public.assets`)).toBe(0);
  });

  it("viewers cannot read the audit log; facility managers only their facility's rows", async () => {
    expect(await count(U.viewer1, `select count(*)::int n from public.audit_log`)).toBe(0);
    const fmOwn = await count(U.fmA1, `select count(*)::int n from public.audit_log`);
    expect(fmOwn).toBeGreaterThanOrEqual(0);
    expect(await count(U.fmA1, `select count(*)::int n from public.audit_log where facility_id = '${facB2}'`)).toBe(0);
    expect(await count(U.admin, `select count(*)::int n from public.audit_log where facility_id = '${facB2}'`)).toBe(1);
  });

  it("members are visible to org-wide roles; others see only themselves", async () => {
    expect(await count(f.a.userId, `select count(*)::int n from public.memberships where org_id = '${f.a.orgId}'`)).toBe(6);
    expect(await count(U.viewer1, `select count(*)::int n from public.memberships`)).toBe(1);
    expect(await count(U.viewer1, `select count(*)::int n from public.facility_grants`)).toBe(1);
  });

  it("nobody can write memberships or grants directly", async () => {
    for (const sql of [
      `update public.memberships set role = 'owner' where user_id = '${U.viewer1}'`,
      `insert into public.facility_grants (user_id, org_id, facility_id) values ('${U.viewer1}', '${f.a.orgId}', '${f.a.facilityId}')`,
      `delete from public.facility_grants`,
      `update public.role_permissions set permission = 'view' where role = 'viewer'`,
    ]) {
      expect(await can(f.a.userId, sql), sql).toBe(false);
    }
  });
});

describe("membership administration", () => {
  it("an owner can change roles and grants, and each change is audited", async () => {
    await withRole(db, "authenticated", f.a.userId, async (tx) => {
      await tx.query(`select public.set_member_role($1, $2, 'facility_manager')`, [f.a.orgId, U.viewer1]);
      await tx.query(`select public.set_facility_grant($1, $2, $3, true)`, [f.a.orgId, U.viewer1, facB2]);
    });
    const r = await db.query<{ action: string }>(`select action from public.audit_log where subject_id = $1 order by created_at`, [U.viewer1]);
    expect(r.rows.map((x) => x.action)).toEqual(["member_role_changed", "facility_grant_changed"]);
    // restore for later tests
    await withRole(db, "authenticated", f.a.userId, async (tx) => {
      await tx.query(`select public.set_facility_grant($1, $2, $3, false)`, [f.a.orgId, U.viewer1, facB2]);
      await tx.query(`select public.set_member_role($1, $2, 'viewer')`, [f.a.orgId, U.viewer1]);
    });
  });

  it("an org_admin can manage scoped roles but cannot create or touch owners and org_admins", async () => {
    expect(await can(U.admin, `select public.set_member_role($1, $2, 'viewer')`, [f.a.orgId, U.fmNone])).toBe(true);
    expect(await can(U.admin, `select public.set_member_role($1, $2, 'facility_manager')`, [f.a.orgId, U.fmNone])).toBe(true);
    expect(await can(U.admin, `select public.set_member_role($1, $2, 'owner')`, [f.a.orgId, U.fmNone])).toBe(false);
    expect(await can(U.admin, `select public.set_member_role($1, $2, 'org_admin')`, [f.a.orgId, U.fmNone])).toBe(false);
    expect(await can(U.admin, `select public.set_member_role($1, $2, 'viewer')`, [f.a.orgId, f.a.userId])).toBe(false);
  });

  it("nobody changes their own role; unknown roles and non-members are refused; scoped roles cannot administer", async () => {
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select public.set_member_role($1, $2, 'viewer')`, [f.a.orgId, f.a.userId]))).rejects.toThrow(/own role/);
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select public.set_member_role($1, $2, 'god')`, [f.a.orgId, U.viewer1]))).rejects.toThrow(/Unknown role/);
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select public.set_member_role($1, $2, 'viewer')`, [f.a.orgId, U.stranger]))).rejects.toThrow(/not a member/);
    expect(await can(U.fmA1, `select public.set_member_role($1, $2, 'viewer')`, [f.a.orgId, U.viewer1])).toBe(false);
    expect(await can(U.viewer1, `select public.set_facility_grant($1, $2, $3, true)`, [f.a.orgId, U.viewer1, facB2])).toBe(false);
  });

  it("grants only apply to facility_manager and viewer, and only to facilities of that organisation", async () => {
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select public.set_facility_grant($1, $2, $3, true)`, [f.a.orgId, U.admin, facB2]))).rejects.toThrow(/every facility/);
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select public.set_facility_grant($1, $2, $3, true)`, [f.a.orgId, U.viewer1, f.b.facilityId]))).rejects.toThrow(/Unknown facility/);
  });
});

describe("migrating existing data", () => {
  it("'manager' members become org_admin and keep working", async () => {
    const old = new PG({ extensions: { pgcrypto } });
    await old.exec(bootstrapSql());
    const dir = join(__dirname, "..", "..", "supabase", "migrations");
    const files = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort();
    const rbac = files.findIndex((x) => x.includes("rbac"));
    for (const file of files.slice(0, rbac)) await old.exec(readFileSync(join(dir, file), "utf8"));
    const u1 = "eeeeeeee-0000-4000-8000-0000000000b1", u2 = "eeeeeeee-0000-4000-8000-0000000000b2";
    await old.query(`insert into auth.users (id, email) values ($1, 'o@example.test'), ($2, 'm@example.test')`, [u1, u2]);
    const org = (await old.query<{ id: string }>(`insert into public.organizations (name) values ('Old Org') returning id`)).rows[0]!.id;
    const fac = (await old.query<{ id: string }>(`insert into public.facilities (org_id, name) values ($1, 'Old Fac') returning id`, [org])).rows[0]!.id;
    await old.query(`insert into public.memberships (user_id, org_id, role) values ($1, $3, 'owner'), ($2, $3, 'manager')`, [u1, u2, org]);
    await old.exec(readFileSync(join(dir, files[rbac]!), "utf8"));
    const r = await old.query<{ user_id: string; role: string }>(`select user_id, role from public.memberships order by role`);
    expect(r.rows.map((x) => x.role).sort()).toEqual(["org_admin", "owner"]);
    await old.exec(`select set_config('request.jwt.claim.sub', '${u2}', false), set_config('request.jwt.claims', '${JSON.stringify({ sub: u2 })}', false); set role authenticated`);
    const made = await old.query(`select public.create_asset('${fac}', 'Works after migration', '') as r`);
    expect(made.rows).toHaveLength(1);
    await old.close();
  });
});

describe("the permission table is the single source of truth", () => {
  it("every role has 'view'; only owners have billing; viewers have nothing else", async () => {
    const r = await db.query<{ role: string; permission: string }>(`select role, permission from public.role_permissions`);
    const by = (role: string) => r.rows.filter((x) => x.role === role).map((x) => x.permission);
    for (const role of ["owner", "org_admin", "facility_manager", "viewer"]) expect(by(role)).toContain("view");
    expect(by("viewer")).toEqual(["view"]);
    expect(by("owner")).toContain("manage_billing");
    expect(by("org_admin")).not.toContain("manage_billing");
    expect(by("facility_manager")).not.toContain("manage_members");
  });
});

describe("my_permissions (drives the interface)", () => {
  const perms = async (userId: string, fac: string) => withRole(db, "authenticated", userId, async (tx) =>
    (await tx.query<{ p: string[] }>(`select public.my_permissions($1, $2) as p`, [f.a.orgId, fac])).rows[0]!.p);
  it("matches the matrix and the grants", async () => {
    expect(await perms(f.a.userId, f.a.facilityId)).toContain("manage_billing");
    expect(await perms(U.admin, f.a.facilityId)).not.toContain("manage_billing");
    expect(await perms(U.fmA1, f.a.facilityId)).toContain("manage_assets");
    expect(await perms(U.fmA1, facB2)).toEqual([]);          // no grant for site 2
    expect(await perms(U.viewer2, facB2)).toEqual(["view"]);
    expect(await perms(U.stranger, f.a.facilityId)).toEqual([]);
  });
});
