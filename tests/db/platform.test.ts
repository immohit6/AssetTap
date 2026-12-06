import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
const U = {
  op: "dddddddd-0000-4000-8000-0000000000a1",         // operator with an authenticator
  opNoMfa: "dddddddd-0000-4000-8000-0000000000a2",    // listed as operator but never enrolled
  customer: "dddddddd-0000-4000-8000-0000000000a3",   // an ordinary customer owner who also has an authenticator
};
beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id) values ($1), ($2)`, [U.op, U.opNoMfa]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [U.op, U.customer]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'owner')`, [U.customer, f.a.orgId]);
  await db.query(`select public.apply_billing_event('evt_p1', 't', $1::uuid, 'starter', 'active', null, null, null, null, now())`, [f.b.orgId]);
});
afterAll(async () => { await db.close(); });

const as = <T,>(user: string, aal: "aal1" | "aal2", fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const overview = (user: string, aal: "aal1" | "aal2") => as(user, aal, async (q) => (await q(`select public.platform_overview() as o`))[0]!.o as Record<string, unknown>[]);

describe("platform operator overview", () => {
  it("an operator with the authenticator code sees every organisation with counts and plan state", async () => {
    await act(db, { action: "collect", pin: f.a.staff[0]!.pin, facilityId: f.a.facilityId, qr: f.a.assets[0]!.qr });
    const rows = await overview(U.op, "aal2");
    expect(rows).toHaveLength(2);
    const a = rows.find((r) => r.org_id === f.a.orgId)!;
    const b = rows.find((r) => r.org_id === f.b.orgId)!;
    expect(a).toMatchObject({ plan_key: "pilot", status: "active", facilities: 1, assets: 3, staff: 3, out_now: 1 });
    expect(b).toMatchObject({ plan_key: "starter", status: "active", out_now: 0 });
  });
  it("returns no personal data: only counts, names of organisations and plan state", async () => {
    const rows = await overview(U.op, "aal2");
    const allowed = ["org_id", "name", "created_at", "plan_key", "status", "facilities", "assets", "staff", "out_now", "last_activity"];
    for (const r of rows) expect(Object.keys(r).sort()).toEqual([...allowed].sort());
    const text = JSON.stringify(rows);
    expect(text).not.toMatch(/@example\.test/);
    for (const s of [...f.a.staff, ...f.b.staff]) expect(text).not.toContain(s.name);
    for (const x of [...f.a.assets, ...f.b.assets]) expect(text).not.toContain(x.name);
  });
  it("refuses a password-only operator session, an unenrolled operator, a customer owner, and anonymous callers", async () => {
    await expect(overview(U.op, "aal1")).rejects.toThrow(/Not authorised/);
    await expect(overview(U.opNoMfa, "aal2")).rejects.toThrow(/Not authorised/);
    await expect(overview(U.customer, "aal2")).rejects.toThrow(/Not authorised/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.platform_overview()`))).rejects.toThrow();
  });
  it("is_platform_admin is false for everyone else", async () => {
    expect((await as(U.op, "aal2", (q) => q(`select public.is_platform_admin() as v`)))[0]!.v).toBe(true);
    expect((await as(U.op, "aal1", (q) => q(`select public.is_platform_admin() as v`)))[0]!.v).toBe(false);
    expect((await as(U.customer, "aal2", (q) => q(`select public.is_platform_admin() as v`)))[0]!.v).toBe(false);
  });
  it("every successful look is logged, and the log cannot be altered", async () => {
    const n = Number((await db.query<{ n: string }>(`select count(*) n from public.platform_audit_log where actor_user_id = $1`, [U.op])).rows[0]!.n);
    expect(n).toBeGreaterThanOrEqual(2);
    await expect(db.query(`delete from public.platform_audit_log`)).rejects.toThrow(/append-only/);
    await expect(db.query(`update public.platform_audit_log set action = 'overview_viewed'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.platform_audit_log`)).rejects.toThrow(/append-only/);
  });
  it("nobody can read or write the operator tables through the API, so no one can make themselves an operator", async () => {
    await expect(as(U.customer, "aal2", (q) => q(`insert into public.platform_admins (user_id) values ($1)`, [U.customer]))).rejects.toThrow(/permission denied/);
    await expect(as(U.op, "aal2", (q) => q(`select * from public.platform_admins`))).rejects.toThrow(/permission denied/);
    await expect(as(U.op, "aal2", (q) => q(`select * from public.platform_audit_log`))).rejects.toThrow(/permission denied/);
  });
});
