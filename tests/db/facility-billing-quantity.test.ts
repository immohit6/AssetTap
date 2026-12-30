import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite;
let f: Fixtures;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); });
afterAll(async () => { await db.close(); });
const svc = (sql: string, p: unknown[] = []) => withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: unknown }>(sql, p)).rows);
const target = async (org: string) => (await svc(`select public.billing_quantity_target($1) as r`, [org]))[0]!.r as { subscription: string; quantity: number } | null;

describe("billing_quantity_target (test report fault 1)", () => {
  it("is nothing for an organisation that is not paying through Stripe", async () => {
    expect(await target(f.a.orgId)).toBeNull();
  });
  it("counts the open facilities of a paying organisation, and follows an added and an archived facility", async () => {
    const org = f.a.orgId;
    await svc(`select public.apply_billing_event('q1', 'customer.subscription.updated', $1::uuid, 'starter', 'active', 'monthly', 'cus_q', 'sub_q', null, now(), null)`, [org]);
    expect(await target(org)).toMatchObject({ subscription: "sub_q", quantity: 1 });
    const fac = (await db.query<{ id: string }>(`insert into public.facilities (org_id, name, timezone) values ($1, 'Second site', 'Australia/Sydney') returning id`, [org])).rows[0]!.id;
    expect((await target(org))!.quantity).toBe(2);
    await db.query(`update public.facilities set archived_at = now() where id = $1`, [fac]);
    expect((await target(org))!.quantity).toBe(1);
    expect(((await svc(`select array(select public.billing_quantity_orgs()) as r`))[0]!.r as string[])).toContain(org);
  });
  it("cannot be called by visitors or managers", async () => {
    await expect(withRole(db, "authenticated", f.a.userId, (tx) => tx.query(`select public.billing_quantity_target($1)`, [f.a.orgId]))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.billing_quantity_orgs()`))).rejects.toThrow(/permission denied/);
  });
});
