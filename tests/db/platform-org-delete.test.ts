/** Migration 20270116000100: the platform owner's Delete customer path. Owner role + fresh authenticator code + exact name; the live-subscription rule stays. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000e1";
const SUPPORT = "dddddddd-0000-4000-8000-0000000000e2";
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const asUser = <T,>(user: string, claims: Record<string, unknown>, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, ...claims })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
const stale = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) - 3600 }] };
const owner = <T,>(fn: (q: Q) => Promise<T>, claims: Record<string, unknown> = fresh) => asUser(OP, claims, fn);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  await db.query(`update public.platform_switches set enabled = true where key = 'customer_delete'`);   // off by default in the database; see org-delete-hardening.test.ts
  for (const [id, email, role] of [[OP, "op@example.test", "owner"], [SUPPORT, "sup@example.test", "service_admin"]] as const) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, email]);
    await db.query(`insert into public.platform_admins (user_id, role) values ($1, $2)`, [id, role]);
    await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [id]);
  }
});
afterAll(async () => { await db.close(); });

describe("platform_org_delete", () => {
  it("a manager and a support administrator cannot use it or preview", async () => {
    await expect(asUser(f.a.userId, { aal: "aal1" }, (q) => q(`select public.platform_org_delete($1, 'Org A')`, [f.a.orgId]))).rejects.toThrow();
    await expect(asUser(SUPPORT, fresh, (q) => q(`select public.platform_org_delete($1, 'Org A')`, [f.a.orgId]))).rejects.toThrow(/Not authorised/);
    await expect(asUser(SUPPORT, fresh, (q) => q(`select public.platform_org_delete_preview($1)`, [f.a.orgId]))).rejects.toThrow(/Not authorised/);
    expect((await db.query(`select 1 from public.organizations where id = $1`, [f.a.orgId])).rows.length).toBe(1);
  });

  it("is not callable by signed-out visitors", async () => {
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.platform_org_delete($1, 'Org A')`, [f.a.orgId]))).rejects.toThrow();
  });

  it("needs a fresh authenticator code", async () => {
    await expect(owner((q) => q(`select public.platform_org_delete($1, 'Org A')`, [f.a.orgId]), stale)).rejects.toThrow(/authenticator code again/);
    expect((await db.query(`select 1 from public.organizations where id = $1`, [f.a.orgId])).rows.length).toBe(1);
  });

  it("needs the exact name", async () => {
    await expect(owner((q) => q(`select public.platform_org_delete($1, 'org a')`, [f.a.orgId]))).rejects.toThrow(/does not match/);
    expect((await db.query(`select 1 from public.organizations where id = $1`, [f.a.orgId])).rows.length).toBe(1);
  });

  it("preview reports a live subscription as blocked, and delete refuses it", async () => {
    await db.query(`insert into public.org_billing (org_id, plan_key, status, stripe_subscription_id) values ($1, 'starter', 'active', 'sub_test')
      on conflict (org_id) do update set plan_key = 'starter', status = 'active', stripe_subscription_id = 'sub_test'`, [f.b.orgId]);
    const p = (await owner((q) => q(`select public.platform_org_delete_preview($1) as p`, [f.b.orgId])))[0]!.p as { blocked_reason: string | null };
    expect(p.blocked_reason).toMatch(/live subscription/);
    await expect(owner((q) => q(`select public.platform_org_delete($1, 'Org B')`, [f.b.orgId]))).rejects.toThrow(/Cancel the subscription/);
    expect((await db.query(`select 1 from public.organizations where id = $1`, [f.b.orgId])).rows.length).toBe(1);
  });

  it("preview lists the photo files still to remove; the owner deletes an eligible customer and the audit entry is kept", async () => {
    const p = (await owner((q) => q(`select public.platform_org_delete_preview($1) as p`, [f.a.orgId])))[0]!.p as { name: string; blocked_reason: string | null; evidence_paths: string[] };
    expect(p).toMatchObject({ name: "Org A", blocked_reason: null, evidence_paths: [] });
    await owner((q) => q(`select public.platform_org_delete($1, 'Org A')`, [f.a.orgId]));
    expect((await db.query(`select 1 from public.organizations where id = $1`, [f.a.orgId])).rows.length).toBe(0);
    expect((await db.query(`select 1 from public.organizations where id = $1`, [f.b.orgId])).rows.length).toBe(1);
    expect((await db.query(`select 1 from public.platform_audit_log where action = 'org_deleted' and detail = $1 and actor_user_id = $2`, [f.a.orgId, OP])).rows.length).toBe(1);
  });
});
