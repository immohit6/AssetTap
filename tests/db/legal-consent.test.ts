/** Migration 20270117000400 (audit finding 18): legal acceptance record and its enforcement. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
const U1 = "eeeeeeee-0000-4000-8000-000000000001";
const U2 = "eeeeeeee-0000-4000-8000-000000000002";
const service = <T,>(fn: (q: (s: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Row[]));
const status = async (u: string) => (await service((q) => q(`select public.legal_status($1) as r`, [u])))[0]!.r as { required: boolean; missing: string[]; current: Record<string, string> };

beforeAll(async () => {
  db = await createDb();
  await db.query(`insert into auth.users (id, email) values ($1, 'one@example.test'), ($2, 'two@example.test')`, [U1, U2]);
});
afterAll(async () => { await db.close(); });

describe("legal consent", () => {
  it("requires nothing until approved versions are published", async () => {
    expect(await status(U1)).toMatchObject({ required: false, missing: [] });
    const r = await service((q) => q(`select public.legal_accept_current($1, 'checkout') as r`, [U1]));
    expect(r[0]!.r).toEqual({});
  });
  it("a version that is not yet effective is not in force", async () => {
    await service((q) => q(`select public.legal_publish_version('terms', 'T-2027-02', now() + interval '30 days')`));
    expect((await status(U1)).required).toBe(false);
  });
  it("once published, both documents are required and missing", async () => {
    await service((q) => q(`select public.legal_publish_version('terms', 'T-2027-01', now() - interval '1 day')`));
    await service((q) => q(`select public.legal_publish_version('privacy', 'P-2027-01', now() - interval '1 day')`));
    expect(await status(U1)).toMatchObject({ required: true, missing: ["privacy", "terms"], current: { terms: "T-2027-01", privacy: "P-2027-01" } });
  });
  it("accepting records the versions in force, once, and only for that person", async () => {
    await service((q) => q(`select public.legal_accept_current($1, 'signup')`, [U1]));
    await service((q) => q(`select public.legal_accept_current($1, 'checkout')`, [U1]));   // repeat: no duplicate
    expect(await status(U1)).toMatchObject({ required: true, missing: [] });
    expect((await status(U2)).missing).toEqual(["privacy", "terms"]);
    expect((await db.query(`select count(*)::int n from public.legal_acceptances where user_id = $1`, [U1])).rows[0]).toEqual({ n: 2 });
  });
  it("a newer version in force asks again, and the old acceptance stays on record", async () => {
    await service((q) => q(`select public.legal_publish_version('terms', 'T-2027-03', now() - interval '1 hour')`));
    expect(await status(U1)).toMatchObject({ missing: ["terms"], current: { terms: "T-2027-03" } });
    expect((await db.query(`select count(*)::int n from public.legal_acceptances where user_id = $1 and version = 'T-2027-01'`, [U1])).rows[0]).toEqual({ n: 1 });
  });
  it("refuses an unknown account and malformed versions", async () => {
    await expect(service((q) => q(`select public.legal_accept_current('eeeeeeee-0000-4000-8000-0000000000ff', 'signup')`))).rejects.toThrow(/unknown account/);
    await expect(service((q) => q(`select public.legal_publish_version('terms', 'bad version!', now())`))).rejects.toThrow();
    await expect(service((q) => q(`select public.legal_publish_version('cookies', 'C1', now())`))).rejects.toThrow();
  });
  it("the record cannot be changed or removed, and no app role can reach it", async () => {
    await expect(db.query(`update public.legal_acceptances set version = 'x'`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.legal_acceptances`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.legal_versions`)).rejects.toThrow(/append-only/);
    for (const role of ["anon", "authenticated"] as const) {
      await expect(withRole(db, role, U1, async (tx) => tx.query(`select public.legal_status($1)`, [U1]))).rejects.toThrow(/permission denied/);
      await expect(withRole(db, role, U1, async (tx) => tx.query(`select * from public.legal_acceptances`))).rejects.toThrow(/permission denied/);
    }
  });
});
