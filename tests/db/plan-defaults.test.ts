/** The shipped starting split of the Stage 5 to 7 features across plans, and the "included in every plan" bar (migration 20270108000200). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
const OP = "dddddddd-0000-4000-8000-0000000000d2";
const fresh = { aal: "aal2", amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] };
type Q = (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
const op = <T,>(fn: (q: Q) => Promise<T>, claims: Record<string, unknown> = fresh) =>
  withRole(db, "authenticated", OP, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: OP, ...claims })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]);
  });
const onPlan = async (plan: string) => (await db.query<{ feature_key: string }>(`select feature_key from public.plan_features where plan_key = $1`, [plan])).rows.map((r) => r.feature_key);
const NEW = ["recurring_tasks", "quarantine", "service_calibration", "operations_report", "all_facilities_report"];

beforeAll(async () => {
  db = await createDb();
  await db.query(`insert into auth.users (id, email) values ($1, 'op2@example.test')`, [OP]);
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [OP]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [OP]);
});
afterAll(async () => { await db.close(); });

describe("the starting split", () => {
  it("Essential has recurring tasks only; Professional adds quarantine and the operations report; Business and the pilot have all five", async () => {
    const mine = async (p: string) => (await onPlan(p)).filter((k) => NEW.includes(k)).sort();
    expect(await mine("starter")).toEqual(["recurring_tasks"]);
    expect(await mine("professional")).toEqual(["operations_report", "quarantine", "recurring_tasks"]);
    expect(await mine("business")).toEqual([...NEW].sort());
    expect(await mine("enterprise")).toEqual([...NEW].sort());
    expect(await mine("pilot")).toEqual([...NEW].sort());
  });
  it("the public catalogue (the website) lists exactly those features", async () => {
    const cat = (await db.query<{ c: { plans: { key: string; features: { key: string }[] }[] } }>(`select public.get_plan_catalogue() c`)).rows[0]!.c;
    const starter = cat.plans.find((p) => p.key === "starter")!.features.map((f) => f.key);
    expect(starter).toContain("recurring_tasks");
    expect(starter).not.toContain("quarantine");
    expect(starter).not.toContain("operations_report");
  });
});

describe("included in every plan", () => {
  it("ticking a feature puts it on every public plan, and the website shows it", async () => {
    const list = [...(await onPlan("starter")), "quarantine"];
    const r = await op((q) => q(`select public.platform_plan_set_baseline($1::text[], 'Everyone gets quarantine') r`, [list]));
    expect((r[0]!.r as { added: string[] }).added).toContain("quarantine");
    for (const p of ["starter", "professional", "business", "enterprise"]) expect(await onPlan(p)).toContain("quarantine");
    const cat = (await db.query<{ c: { plans: { key: string; features: { key: string }[] }[] } }>(`select public.get_plan_catalogue() c`)).rows[0]!.c;
    for (const p of cat.plans) expect(p.features.map((f) => f.key)).toContain("quarantine");
  });
  it("unticking is refused while customers are on a plan, and nothing changes", async () => {
    const want = (await onPlan("starter")).filter((k) => k !== "quarantine");
    await db.query(`insert into auth.users (id, email) values ('dddddddd-0000-4000-8000-0000000000e1', 'cust@example.test')`);
    await db.query(`insert into public.organizations (id, name) values ('dddddddd-0000-4000-8000-0000000000e2', 'Cust')`);
    await db.query(`insert into public.org_billing (org_id, plan_key, status, interval) values ('dddddddd-0000-4000-8000-0000000000e2', 'starter', 'active', 'monthly')
                    on conflict (org_id) do update set plan_key = 'starter', status = 'active', interval = 'monthly'`);
    await expect(op((q) => q(`select public.platform_plan_set_baseline($1::text[], 'Take it away') r`, [want]))).rejects.toThrow(/cannot be taken away/);
    expect(await onPlan("starter")).toContain("quarantine");
  });
  it("it needs a fresh authenticator code and a reason, and a feature's requirement must be ticked too", async () => {
    const cur = await onPlan("starter");
    const without = [...cur.filter((k) => k !== "operations_report"), "all_facilities_report"];
    await expect(op((q) => q(`select public.platform_plan_set_baseline($1::text[], 'Needs a code') r`, [cur]), { aal: "aal2", amr: [{ method: "totp", timestamp: 1000 }] })).rejects.toThrow(/authenticator code again/);
    await expect(op((q) => q(`select public.platform_plan_set_baseline($1::text[], '') r`, [cur]))).rejects.toThrow(/Give a reason/);
    await expect(op((q) => q(`select public.platform_plan_set_baseline($1::text[], 'Dependency check') r`, [without]))).rejects.toThrow(/needs .* as well/);
  });
});
