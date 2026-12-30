/**
 * Operator-sent password reset link (migration 20270120000100), against the real migrations: who may send one,
 * the fresh-code and call-back rules, platform staff and own-account refusals, the hourly limit and the audit trail.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
interface Claims { aal?: "aal1" | "aal2"; codeMinutesAgo?: number | null }
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, c: Claims = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const now = Math.floor(Date.now() / 1000);
    const amr = c.codeMinutesAgo == null ? [{ method: "password", timestamp: now - 3600 }]
      : [{ method: "password", timestamp: now - 3600 }, { method: "totp", timestamp: now - c.codeMinutesAgo * 60 }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: c.aal ?? "aal1", amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const one = async (user: string, sql: string, p: unknown[] = [], c: Claims = {}) => (await as(user, (q) => q(sql, p), c))[0]!.r;
const STAFF: Claims = { aal: "aal2", codeMinutesAgo: 2 };
const STALE: Claims = { aal: "aal2", codeMinutesAgo: 30 };
const CHECK = "Called 0412 345 678 on file, confirmed name and organisation";

let n = 0;
const newUser = async (tag: string, meta: Record<string, unknown> = {}) => {
  const id = `e1e1e1e1-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3, now())`,
    [id, `${tag}${n}@example.test`, JSON.stringify(meta)]);
  return { id, email: `${tag}${n}@example.test` };
};
async function customerManager(tag: string) {
  const u = await newUser(`${tag}-owner`, { full_name: "Sarah Nguyen", phone: "0412 345 678" });
  await as(u.id, (q) => q(`select public.create_organization_with_facility($1, 'Facility A', 'Australia/Sydney', 12, 'professional', 'monthly')`, [`${tag} Care`]));
  return u;
}
async function platformStaff(role: "owner" | "service_admin") {
  const u = await newUser(`platform-${role}`);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, $2)`, [u.id, role]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [u.id]);
  return u;
}
const sends = async (user: string) =>
  Number((await db.query<{ c: number }>(`select count(*)::int as c from public.platform_audit_log where action = 'password_reset_link_sent' and detail like $1 || '%'`, [user])).rows[0]!.c);

beforeAll(async () => { db = await createDb(); });
afterAll(async () => { await db.close(); });

describe("operator-sent password reset link", () => {
  it("a platform owner finds the manager, sees the phone on file, and the send returns only the e-mail on the account", async () => {
    const m = await customerManager("look");
    const op = await platformStaff("owner");
    const found = await one(op.id, `select public.platform_password_reset_lookup($1) as r`, [`  ${m.email.toUpperCase()} `], STAFF);
    expect(found).toMatchObject({ found: true, user_id: m.id, email: m.email, full_name: "Sarah Nguyen", phone_on_file: "0412 345 678", is_platform_staff: false, sent_last_hour: 0 });
    expect((found as { organisations: unknown[] }).organisations).toEqual([{ name: "look Care", role: "owner" }]);
    expect(await one(op.id, `select public.platform_password_reset_lookup('nobody@example.test') as r`, [], STAFF)).toEqual({ found: false });

    const out = await one(op.id, `select public.platform_request_password_reset($1, $2) as r`, [m.id, CHECK], STAFF);
    expect(out).toEqual({ email: m.email });
    expect(await sends(m.id)).toBe(1);
    const log = (await db.query(`select actor_user_id, org_id from public.platform_audit_log where action = 'password_reset_link_sent' and detail like $1 || '%'`, [m.id])).rows[0] as { actor_user_id: string; org_id: string | null };
    expect(log.actor_user_id).toBe(op.id);
    expect(log.org_id).not.toBeNull();
    expect((await db.query(`select 1 from public.platform_audit_log where actor_user_id = $1 and action = 'password_reset_lookup'`, [op.id])).rows.length).toBe(2);
  });

  it("service administrators may send one too; customers, anonymous visitors and stale sign-ins may not", async () => {
    const m = await customerManager("who");
    const sa = await platformStaff("service_admin");
    await one(sa.id, `select public.platform_request_password_reset($1, $2) as r`, [m.id, CHECK], STAFF);
    const other = await customerManager("other");
    await expect(as(other.id, (q) => q(`select public.platform_request_password_reset($1, $2)`, [m.id, CHECK]), STAFF)).rejects.toThrow(/Not authorised/);
    await expect(as(other.id, (q) => q(`select public.platform_password_reset_lookup($1)`, [m.email]), STAFF)).rejects.toThrow(/Not authorised/);
    await expect(as(sa.id, (q) => q(`select public.platform_request_password_reset($1, $2)`, [m.id, CHECK]), STALE)).rejects.toThrow(/authenticator code again/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.platform_request_password_reset($1, $2)`, [m.id, CHECK]))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.platform_password_reset_lookup($1)`, [m.email]))).rejects.toThrow(/permission denied/);
    expect(await sends(m.id)).toBe(1);
  });

  it("needs a recorded identity check, and refuses platform staff, the caller's own account and non-customers", async () => {
    const m = await customerManager("rules");
    const op = await platformStaff("owner");
    await expect(as(op.id, (q) => q(`select public.platform_request_password_reset($1, 'called')`, [m.id]), STAFF)).rejects.toThrow(/confirmed who this person is/);
    const otherOp = await platformStaff("service_admin");
    await expect(as(op.id, (q) => q(`select public.platform_request_password_reset($1, $2)`, [otherOp.id, CHECK]), STAFF)).rejects.toThrow(/platform recovery procedure/);
    await expect(as(op.id, (q) => q(`select public.platform_request_password_reset($1, $2)`, [op.id, CHECK]), STAFF)).rejects.toThrow(/your own password/);
    const loner = await newUser("loner");
    await expect(as(op.id, (q) => q(`select public.platform_request_password_reset($1, $2)`, [loner.id, CHECK]), STAFF)).rejects.toThrow(/customer organisation/);
    await expect(as(op.id, (q) => q(`select public.platform_request_password_reset($1, $2)`, ["e1e1e1e1-0000-4000-8000-999999999999", CHECK]), STAFF)).rejects.toThrow(/No account/);
    expect(await sends(m.id)).toBe(0);
  });

  it("allows at most three links for one person in an hour, and the log cannot be edited", async () => {
    const m = await customerManager("limit");
    const op = await platformStaff("owner");
    for (let i = 0; i < 3; i++) await one(op.id, `select public.platform_request_password_reset($1, $2) as r`, [m.id, CHECK], STAFF);
    await expect(as(op.id, (q) => q(`select public.platform_request_password_reset($1, $2)`, [m.id, CHECK]), STAFF)).rejects.toThrow(/last hour/);
    expect(await one(op.id, `select public.platform_password_reset_lookup($1) as r`, [m.email], STAFF)).toMatchObject({ sent_last_hour: 3 });
    await expect(as(op.id, (q) => q(`delete from public.platform_audit_log where action = 'password_reset_link_sent'`), STAFF)).rejects.toThrow();
    expect(await sends(m.id)).toBe(3);
  });
});
