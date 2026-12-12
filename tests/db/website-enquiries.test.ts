/**
 * Website enquiries (migration 20270118000100). The public site can only reach this through the server route.
 * Two unrelated organisations are present, and every role is tried: nobody except the server may write, and only platform staff may read.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000f1";   // platform owner
const SA = "dddddddd-0000-4000-8000-0000000000f2";   // platform service administrator
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const store = (o: Partial<Record<string, unknown>> = {}) => {
  const v = { type: "demo", name: "Dana Lee", email: "Dana@Example.com", org: "Riverside Care", message: "Hello", plan: null, equipment: 40, facilities: 2, source: "/pricing", ...o };
  return withRole(db, "service_role", null, (tx) => tx.query<{ id: string }>(
    `select public.record_website_enquiry($1,$2,$3,$4,$5,$6,$7,$8,$9) as id`, [v.type, v.name, v.email, v.org, v.message, v.plan, v.equipment, v.facilities, v.source]));
};
const asUser = <T,>(user: string, aal: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Json[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, email: `${user.slice(0, 8)}@example.test`, aal, amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Json[]);
  });
const rows = async (sql: string, p: unknown[] = []) => (await db.query<Json>(sql, p)).rows;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const [id, e] of [[OP, "op"], [SA, "sa"]]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${e}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [OP, SA]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [OP, SA]);
});
afterAll(async () => { await db.close(); });

describe("storing", () => {
  it("stores a tidy row and lower-cases the address", async () => {
    await store({ name: "  Dana\u0001 Lee ", message: "Hi\u001b there" });
    const [r] = await rows(`select * from public.website_enquiries order by created_at desc limit 1`);
    expect(r).toMatchObject({ name: "Dana Lee", email: "dana@example.com", message: "Hi there", status: "new", equipment_count: 40 });
  });
  it.each([
    ["unknown type", { type: "billing" }], ["empty name", { name: "  " }], ["bad email", { email: "nope" }], ["empty organisation", { org: "" }],
    ["huge message", { message: "x".repeat(2001) }], ["zero equipment", { equipment: 0 }], ["negative facilities", { facilities: -2 }], ["long plan", { plan: "p".repeat(61) }],
  ])("refuses %s even if the route let it through", async (_n, o) => { await expect(store(o)).rejects.toThrow(); });
  it("stops taking enquiries after 300 in a day", async () => {
    await db.exec(`insert into public.website_enquiries (enquiry_type, name, email, organisation) select 'general', 'n', 'n' || g || '@e.test', 'o' from generate_series(1, 300) g`);
    await expect(store()).rejects.toThrow(/limit/i);
    await db.exec(`delete from public.website_enquiries`);
  });
});

describe("who can touch the table", () => {
  it("nobody can read or write it directly, whatever their role", async () => {
    await store();
    for (const [role, user] of [["anon", null], ["authenticated", f.a.userId], ["authenticated", f.b.userId], ["authenticated", OP], ["service_role", null]] as const) {
      await expect(withRole(db, role, user, (tx) => tx.query(`select * from public.website_enquiries`)), `${role} select`).rejects.toThrow(/permission denied/);
      await expect(withRole(db, role, user, (tx) => tx.query(`insert into public.website_enquiries (enquiry_type, name, email, organisation) values ('demo','a','a@b.cd','c')`)), `${role} insert`).rejects.toThrow(/permission denied/);
      await expect(withRole(db, role, user, (tx) => tx.query(`delete from public.website_enquiries`)), `${role} delete`).rejects.toThrow(/permission denied/);
    }
  });
  it("only the server may store; signed-in users and visitors may not call it", async () => {
    for (const [role, user] of [["anon", null], ["authenticated", f.a.userId], ["authenticated", OP]] as const)
      await expect(withRole(db, role, user, (tx) => tx.query(`select public.record_website_enquiry('demo','a','a@b.cd','c',null,null,null,null,null)`)), role).rejects.toThrow(/permission denied/);
  });
});

describe("reading the list", () => {
  it("platform owner and service administrator can read it", async () => {
    for (const u of [OP, SA]) { const r = await asUser(u, "aal2", (q) => q(`select * from public.platform_list_website_enquiries(10)`)); expect(r.length).toBeGreaterThan(0); }
  });
  it("customers of either organisation cannot", async () => {
    for (const u of [f.a.userId, f.b.userId]) await expect(asUser(u, "aal2", (q) => q(`select * from public.platform_list_website_enquiries(10)`))).rejects.toThrow(/Not authorised/);
  });
  it("a visitor cannot", async () => {
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select * from public.platform_list_website_enquiries(10)`))).rejects.toThrow(/permission denied/);
  });
  it("caps the page size", async () => {
    const r = await asUser(OP, "aal2", (q) => q(`select * from public.platform_list_website_enquiries(100000)`)); expect(r.length).toBeLessThanOrEqual(500);
  });
});

describe("handling an enquiry", () => {
  it("marks it read, audited, and refuses outsiders and bad statuses", async () => {
    const id = (await rows(`select id from public.website_enquiries limit 1`))[0]!.id as string;
    await asUser(SA, "aal2", (q) => q(`select public.platform_set_website_enquiry_status($1, 'read')`, [id]));
    expect((await rows(`select status, handled_at is not null as done from public.website_enquiries where id = $1`, [id]))[0]).toEqual({ status: "read", done: true });
    expect((await rows(`select action, detail from public.platform_audit_log where action = 'website_enquiry_status'`))[0]).toMatchObject({ detail: id });
    await expect(asUser(OP, "aal2", (q) => q(`select public.platform_set_website_enquiry_status($1, 'deleted')`, [id]))).rejects.toThrow(/Unknown status/);
    await expect(asUser(f.a.userId, "aal2", (q) => q(`select public.platform_set_website_enquiry_status($1, 'spam')`, [id]))).rejects.toThrow(/Not authorised/);
    await expect(asUser(OP, "aal2", (q) => q(`select public.platform_set_website_enquiry_status('00000000-0000-4000-8000-000000000000', 'read')`))).rejects.toThrow(/not found/);
  });
});
