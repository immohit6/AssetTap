/** Migration 20270117000200 (audit findings 1, 2, 20): the delete switch lives in the database, file removal is queued in the delete transaction, and orphaned sign-ins are retained 30 days. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "eeeeeeee-0000-4000-8000-0000000000e1";
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const asUser = <T,>(user: string, claims: Record<string, unknown>, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, ...claims })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
const owner = <T,>(fn: (q: Q) => Promise<T>) => asUser(OP, fresh, fn);
const svc = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Record<string, unknown>[]));
const orgExists = async (id: string) => (await db.query(`select 1 from public.organizations where id = $1`, [id])).rows.length === 1;
const path = (n: string) => `${"1".repeat(36)}/${"2".repeat(36)}/${"3".repeat(36)}/${n.repeat(36)}.jpg`;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test')`, [OP]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner')`, [OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
});
afterAll(async () => { await db.close(); });

describe("the delete switch is enforced by the database (finding 1)", () => {
  it("is off by default, so a signed-in platform owner with a fresh code still cannot delete, and the page is told why", async () => {
    expect((await db.query(`select enabled from public.platform_switches where key = 'customer_delete'`)).rows[0]).toEqual({ enabled: false });
    await expect(owner((q) => q(`select public.platform_org_delete($1, 'Org A')`, [f.a.orgId]))).rejects.toThrow(/switched off/);
    expect(await orgExists(f.a.orgId)).toBe(true);
    const p = (await owner((q) => q(`select public.platform_org_delete_preview($1) as p`, [f.a.orgId])))[0]!.p as { blocked_reason: string | null };
    expect(p.blocked_reason).toMatch(/switched off/);
  });
  it("nobody who can sign in can read or change the switch", async () => {
    await expect(owner((q) => q(`select * from public.platform_switches`))).rejects.toThrow();
    await expect(owner((q) => q(`update public.platform_switches set enabled = true`))).rejects.toThrow();
    await expect(asUser(f.a.userId, { aal: "aal1" }, (q) => q(`update public.platform_switches set enabled = true`))).rejects.toThrow();
    expect((await db.query(`select enabled from public.platform_switches where key = 'customer_delete'`)).rows[0]).toEqual({ enabled: false });
  });
  it("once an operator turns it on, the same call works", async () => {
    await db.query(`update public.platform_switches set enabled = true where key = 'customer_delete'`);
    await owner((q) => q(`select public.platform_org_delete($1, 'Org A')`, [f.a.orgId]));
    expect(await orgExists(f.a.orgId)).toBe(false);
    expect(await orgExists(f.b.orgId)).toBe(true);
  });
});

describe("photo files are queued inside the delete transaction (finding 2)", () => {
  it("queues the files with the delete, and a failed delete queues nothing", async () => {
    await db.query(`set session_replication_role = replica`);
    await db.query(`insert into public.inspection_evidence (org_id, facility_id, session_id, storage_path, sha256, bytes, retention_until)
      values ($1, gen_random_uuid(), gen_random_uuid(), $2, repeat('a', 64), 100, now() + interval '1 year')`, [f.b.orgId, path("4")]);
    await db.query(`set session_replication_role = origin`);
    // wrong name: the delete fails, so nothing is queued
    await expect(svc((q) => q(`select public.delete_organisation($1, 'wrong')`, [f.b.orgId]))).rejects.toThrow(/does not match/);
    expect((await db.query(`select count(*)::int as n from public.storage_cleanup_queue`)).rows[0]).toEqual({ n: 0 });
    await svc((q) => q(`select public.delete_organisation($1, 'Org B')`, [f.b.orgId]));
    const rows = (await db.query(`select bucket, path, attempts, done_at from public.storage_cleanup_queue`)).rows as { bucket: string; path: string; attempts: number; done_at: unknown }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ bucket: "inspection-evidence", path: path("4"), attempts: 0, done_at: null });
  });
  it("removal can be retried until it works: claim, fail, claim again, then done", async () => {
    const c1 = await svc((q) => q(`select * from public.storage_cleanup_claim(10)`));
    expect(c1).toHaveLength(1);
    const id = c1[0]!.id as number;
    await svc((q) => q(`select public.storage_cleanup_failed(array[$1::bigint], 'storage unavailable')`, [id]));
    expect((await svc((q) => q(`select public.storage_cleanup_pending() as n`)))[0]!.n).toBe(1);
    const c2 = await svc((q) => q(`select * from public.storage_cleanup_claim(10)`));
    expect(c2).toHaveLength(1);
    expect((await db.query(`select attempts, last_error from public.storage_cleanup_queue`)).rows[0]).toMatchObject({ attempts: 2, last_error: "storage unavailable" });
    expect((await svc((q) => q(`select public.storage_cleanup_done(array[$1::bigint]) as n`, [id])))[0]!.n).toBe(1);
    expect((await svc((q) => q(`select public.storage_cleanup_pending() as n`)))[0]!.n).toBe(0);
    expect(await svc((q) => q(`select * from public.storage_cleanup_claim(10)`))).toHaveLength(0);
  });
  it("the queue and its functions are not reachable by anyone who can sign in", async () => {
    await expect(owner((q) => q(`select * from public.storage_cleanup_claim(10)`))).rejects.toThrow();
    await expect(asUser(f.a.userId, { aal: "aal1" }, (q) => q(`select * from public.storage_cleanup_queue`))).rejects.toThrow();
    await expect(svc((q) => q(`select * from public.storage_cleanup_claim(5000)`))).rejects.toThrow(/Bad limit/);
  });
});

describe("sign-in accounts left with nothing are kept 30 days, then released (finding 20)", () => {
  const SOLO = "eeeeeeee-0000-4000-8000-0000000000f1";
  const BOTH = "eeeeeeee-0000-4000-8000-0000000000f2";
  let orgC = ""; let orgD = ""; let orgE = "";
  beforeAll(async () => {
    await db.query(`insert into auth.users (id, email) values ($1, 'solo@example.test'), ($2, 'both@example.test')`, [SOLO, BOTH]);
    const mk = async (u: string, name: string) => ((await withRole(db, "authenticated", u, async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: u, aal: "aal1" })]);
      return (await tx.query(`select public.create_organization_with_facility($1, 'Main', 'Australia/Sydney', 5, 'professional', 'monthly') as r`, [name])).rows;
    }))[0] as { r: { org_id: string } }).r.org_id;
    orgC = await mk(SOLO, "Retention C");
    orgD = await mk(BOTH, "Retention D");
    await db.query(`insert into auth.users (id, email) values ('eeeeeeee-0000-4000-8000-0000000000f3', 'e@example.test')`);
    orgE = await mk("eeeeeeee-0000-4000-8000-0000000000f3", "Retention E");
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [BOTH, orgE]);   // BOTH also belongs here, so deleting Retention D leaves them with an organisation
  });
  it("queues only people who belong to nothing else, never platform staff", async () => {
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer') on conflict do nothing`, [OP, orgC]);
    await svc((q) => q(`select public.delete_organisation($1, 'Retention C')`, [orgC]));
    const queued = (await db.query(`select user_id from public.account_retention_queue`)).rows.map((r) => (r as { user_id: string }).user_id);
    expect(queued).toContain(SOLO);
    expect(queued).not.toContain(OP);
  });
  it("a person who still belongs to another organisation is not queued", async () => {
    await db.query(`update public.platform_switches set enabled = true`);
    await svc((q) => q(`select public.delete_organisation($1, 'Retention D')`, [orgD]));
    const queued = (await db.query(`select user_id from public.account_retention_queue`)).rows.map((r) => (r as { user_id: string }).user_id);
    expect(queued).not.toContain(BOTH);
  });
  it("nothing is due before 30 days; after 30 days only still-orphaned accounts are due; a returning person is removed from the queue", async () => {
    expect(await svc((q) => q(`select * from public.account_retention_due(10)`))).toHaveLength(0);
    await db.query(`update public.account_retention_queue set retain_until = now() - interval '1 day'`);
    const due = (await svc((q) => q(`select * from public.account_retention_due(10)`))).map((r) => r.user_id);
    expect(due).toContain(SOLO);
    expect(due).not.toContain(BOTH);
    expect(due).not.toContain(OP);
    // SOLO joins another organisation before the job removes them: they are dropped from the queue and never due
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [SOLO, orgE]);
    const after = (await svc((q) => q(`select * from public.account_retention_due(10)`))).map((r) => r.user_id);
    expect(after).not.toContain(SOLO);
    expect((await db.query(`select 1 from public.account_retention_queue where user_id = $1`, [SOLO])).rows).toHaveLength(0);
  });
  it("account functions are service-role only", async () => {
    await expect(owner((q) => q(`select * from public.account_retention_due(10)`))).rejects.toThrow();
  });
});
