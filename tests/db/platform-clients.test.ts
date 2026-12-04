import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
const U = {
  op: "dddddddd-0000-4000-8000-0000000000b1",
  opNoMfa: "dddddddd-0000-4000-8000-0000000000b2",
  customer: "dddddddd-0000-4000-8000-0000000000b3",
  admin: "dddddddd-0000-4000-8000-0000000000b4",
  admin2: "dddddddd-0000-4000-8000-0000000000b5",
};
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const as = <T,>(user: string, aal: "aal1" | "aal2", fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const create = (user: string, aal: "aal1" | "aal2", email = "admin@example.test", org = "Sunny Gardens", fac = "East Wing", tz = "Australia/Sydney") =>
  as(user, aal, async (q) => (await q(`select public.platform_create_client($1, $2, $3, $4) as r`, [org, fac, tz, email]))[0]!.r as { org_id: string; facility_id: string });

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id) values ($1), ($2)`, [U.op, U.opNoMfa]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [U.op, U.customer]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'owner')`, [U.customer, f.a.orgId]);
});
afterAll(async () => { await db.close(); });

describe("operator sets up a client", () => {
  it("creates the organisation and first facility, keeps the operator as owner, and makes the chosen person administrator", async () => {
    const r = await create(U.op, "aal2");
    const members = (await db.query<{ user_id: string; role: string }>(`select user_id, role from public.memberships where org_id = $1 order by role`, [r.org_id])).rows;
    expect(members).toEqual([{ user_id: U.admin, role: "org_admin" }, { user_id: U.op, role: "owner" }]);
    expect((await db.query<{ name: string; timezone: string }>(`select name, timezone from public.facilities where id = $1`, [r.facility_id])).rows[0]).toEqual({ name: "East Wing", timezone: "Australia/Sydney" });
    expect((await db.query<{ action: string }>(`select action from public.platform_audit_log where action = 'client_created'`)).rows).toHaveLength(1);
    const log = (await db.query<{ action: string; detail: string }>(`select action, detail from public.audit_log where org_id = $1`, [r.org_id])).rows;
    expect(log).toEqual([{ action: "client_created", detail: expect.stringContaining("AssetTap team") }]);
  });
  it("the administrator can then see the organisation and set up staff roles but cannot create administrators or see billing", async () => {
    const org = (await db.query<{ org_id: string }>(`select org_id from public.memberships where user_id = $1`, [U.admin])).rows[0]!.org_id;
    const team = await as(U.admin, "aal1", (q) => q(`select * from public.list_team($1)`, [org]));
    expect(team.map((t) => t.role).sort()).toEqual(["org_admin", "owner"]);
    await db.query(`insert into auth.users (id, email) values ('dddddddd-0000-4000-8000-0000000000c1', 'mgr@example.test')`);
    await db.query(`insert into public.memberships (user_id, org_id, role) values ('dddddddd-0000-4000-8000-0000000000c1', $1, 'viewer')`, [org]);
    await as(U.admin, "aal1", (q) => q(`select public.set_member_role($1, 'dddddddd-0000-4000-8000-0000000000c1', 'facility_manager')`, [org]));
    await expect(as(U.admin, "aal1", (q) => q(`select public.set_member_role($1, 'dddddddd-0000-4000-8000-0000000000c1', 'org_admin')`, [org]))).rejects.toThrow(/Not authorised/);
    await expect(as(U.admin, "aal1", (q) => q(`select public.get_billing_summary($1)`, [org]))).rejects.toThrow(/Not authorised/);
  });
  it("is refused for customers, operators without the authenticator code, and anyone signed in with a password only", async () => {
    await expect(create(U.customer, "aal2", "admin2@example.test")).rejects.toThrow(/Not authorised/);
    await expect(create(U.opNoMfa, "aal2", "admin2@example.test")).rejects.toThrow(/Not authorised/);
    await expect(create(U.op, "aal1", "admin2@example.test")).rejects.toThrow(/Not authorised/);
  });
  it("is refused for anonymous callers", async () => {
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.platform_create_client('X','Y','Australia/Sydney','admin2@example.test')`))).rejects.toThrow();
  });
  it("needs an existing account and refuses people who already belong to an organisation, the operator, or other operators", async () => {
    await expect(create(U.op, "aal2", "nobody@example.test")).rejects.toThrow(/sign up first/);
    await expect(create(U.op, "aal2", "customer@example.test")).rejects.toThrow(/already belongs/);
    await expect(create(U.op, "aal2", "op@example.test")).rejects.toThrow(/not yourself/);
    await expect(create(U.op, "aal2", "opNoMfa@example.test")).rejects.toThrow(/platform operator/);
    await expect(create(U.op, "aal2", "admin@example.test")).rejects.toThrow(/already belongs/);
  });
  it("validates names, time zone and e-mail", async () => {
    await expect(create(U.op, "aal2", "admin2@example.test", "  ")).rejects.toThrow(/name/);
    await expect(create(U.op, "aal2", "admin2@example.test", "Org", "")).rejects.toThrow(/facility a name/);
    await expect(create(U.op, "aal2", "admin2@example.test", "Org", "Fac", "Mars/Base")).rejects.toThrow(/time zone/);
    await expect(create(U.op, "aal2", "not-an-email")).rejects.toThrow(/e-mail/);
  });
  it("matches the e-mail ignoring capitals and spaces, and the second administrator gets a separate client", async () => {
    const r = await create(U.op, "aal2", "  ADMIN2@Example.test ", "Second Client");
    expect((await db.query<{ role: string }>(`select role from public.memberships where org_id = $1 and user_id = $2`, [r.org_id, U.admin2])).rows[0]!.role).toBe("org_admin");
  });
  it("keeps clients apart: the administrator of one cannot see another", async () => {
    const orgs = (await as(U.admin, "aal1", (q) => q(`select id from public.organizations`))).map((o) => o.id);
    expect(orgs).toHaveLength(1);
  });
});
