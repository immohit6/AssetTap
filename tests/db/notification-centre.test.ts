/** Stage 4 (migration 20270110000300): the notification centre shows a person only their own alerts; the daily job log is append-only and owner-readable. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000d1";
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const asUser = <T,>(user: string, claims: Record<string, unknown>, fn: (q: Q) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, ...claims })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const A = <T,>(fn: (q: Q) => Promise<T>) => asUser(f.a.userId, { aal: "aal1" }, fn);
const B = <T,>(fn: (q: Q) => Promise<T>) => asUser(f.b.userId, { aal: "aal1" }, fn);
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
const put = (org: typeof f.a, user: string, key: string, createdAgo = "0 days") => db.query(
  `insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, created_at)
   values ($1, $2, 'fault', $3, $4, 'x@example.test', '{"asset_name":"Phone 1"}'::jsonb, now() - $5::interval)`, [org.orgId, org.facilityId, key, user, createdAgo]);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test')`, [OP]);
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
  await put(f.a, f.a.userId, "k1"); await put(f.a, f.a.userId, "k2"); await put(f.a, f.a.userId, "old", "45 days"); await put(f.b, f.b.userId, "kb");
});
afterAll(async () => { await db.close(); });

describe("notification centre", () => {
  it("shows only my own alerts from the last 30 days, with the unread count", async () => {
    const r = (await A((q) => q(`select public.my_notifications(50) as r`)))[0]!.r as { unread: number; items: { id: string; payload: { asset_name: string } }[] };
    expect(r.items.length).toBe(2); expect(r.unread).toBe(2);
    expect(r.items[0]!.payload.asset_name).toBe("Phone 1");
    expect(JSON.stringify(r)).not.toContain("x@example.test");   // the email address is never returned
    const other = (await B((q) => q(`select public.my_notifications(50) as r`)))[0]!.r as { items: unknown[] };
    expect(other.items.length).toBe(1);
  });
  it("marking read only touches my rows, and the count drops", async () => {
    expect((await B((q) => q(`select public.mark_notifications_read(null) as n`)))[0]!.n).toBe(1);
    expect((await A((q) => q(`select public.my_unread_notifications() as n`)))[0]!.n).toBe(2);
    const one = ((await A((q) => q(`select public.my_notifications(50) as r`)))[0]!.r as { items: { id: string }[] }).items[0]!.id;
    expect((await A((q) => q(`select public.mark_notifications_read(array[$1::uuid]) as n`, [one])))[0]!.n).toBe(1);
    expect((await A((q) => q(`select public.my_unread_notifications() as n`)))[0]!.n).toBe(1);
  });
  it("a signed-out caller and direct table access are refused", async () => {
    await expect(asUser("00000000-0000-0000-0000-000000000000", { aal: "aal1" }, (q) => q(`select * from public.notification_outbox`))).rejects.toThrow();
    await expect(db.query(`select public.my_notifications(5)`)).rejects.toThrow(/Not authorised/);
  });
});

describe("daily job log", () => {
  it("is append-only, owner-readable, and not callable by signed-in users", async () => {
    await db.query(`select public.record_job_run('daily', false, '[{"name":"sweep_alerts","ok":false,"ms":5,"error":"boom"}]'::jsonb)`);
    const runs = (await asUser(OP, fresh, (q) => q(`select public.platform_job_runs(5) as r`)))[0]!.r as { ok: boolean; detail: { error: string }[] }[];
    expect(runs[0]).toMatchObject({ ok: false }); expect(runs[0]!.detail[0]!.error).toBe("boom");
    await expect(db.query(`update public.job_runs set ok = true`)).rejects.toThrow(/append-only/);
    await expect(A((q) => q(`select public.platform_job_runs(5)`))).rejects.toThrow(/Not authorised/);
    await expect(A((q) => q(`select public.record_job_run('daily', true, '[]'::jsonb)`))).rejects.toThrow();
  });
});
