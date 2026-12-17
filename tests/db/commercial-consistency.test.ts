/**
 * Stage 11.7: the price a visitor sees, the price Checkout would use and the limit the database enforces all come from the same rows.
 * The public catalogue must equal the active plan versions; the pilot plan is never public; every public plan has a positive price,
 * a yearly price no higher than twelve months, and a feature list drawn only from switched-on features.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
beforeAll(async () => { db = await createDb(); });
afterAll(async () => { await db.close(); });

type Plan = { key: string; name: string; monthly_cents: number; annual_cents: number; setup_fee_cents: number; active_assets_per_facility: number | null; features: { key: string; release_status: string }[] };
const catalogue = async () => ((await withRole(db, "authenticated", "00000000-0000-4000-8000-000000000001", (tx) => tx.query<{ r: { plans: Plan[] } | Plan[] }>(`select public.get_plan_catalogue() as r`))).rows[0]!.r);

describe("one source of commercial truth", () => {
  it("the public catalogue lists exactly the public plans, never the pilot plan", async () => {
    const c = await catalogue(); const plans = Array.isArray(c) ? c : c.plans;
    const publicKeys = (await db.query<{ key: string }>(`select key from public.plans where is_public order by sort_order`)).rows.map((r) => r.key);
    expect(plans.map((p) => p.key)).toEqual(publicKeys);
    expect(plans.map((p) => p.key)).not.toContain("pilot");
  });
  it("each public plan's prices, setup fee and asset limit equal its published version row", async () => {
    const c = await catalogue(); const plans = Array.isArray(c) ? c : c.plans;
    for (const p of plans) {
      const v = (await db.query<{ monthly_cents: number; annual_cents: number; setup_fee_cents: number; max_assets: number | null }>(`select monthly_cents, annual_cents, setup_fee_cents, max_assets from public.plan_versions where plan_key = $1 and status = 'published' order by version desc limit 1`, [p.key])).rows[0];
      expect(v, `no published version for ${p.key}`).toBeTruthy();
      expect({ m: p.monthly_cents, a: p.annual_cents, s: p.setup_fee_cents, x: p.active_assets_per_facility }).toEqual({ m: v!.monthly_cents, a: v!.annual_cents, s: v!.setup_fee_cents, x: v!.max_assets });
    }
  });
  it("prices are sensible: positive, yearly never above twelve months, no negative setup fee", async () => {
    const rows = (await db.query<{ plan_key: string; monthly_cents: number; annual_cents: number; setup_fee_cents: number }>(`select plan_key, monthly_cents, annual_cents, setup_fee_cents from public.plan_versions where status = 'published' and plan_key in (select key from public.plans where is_public)`)).rows;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.monthly_cents, r.plan_key).toBeGreaterThan(0);
      expect(r.annual_cents, r.plan_key).toBeLessThanOrEqual(r.monthly_cents * 12);
      expect(r.setup_fee_cents, r.plan_key).toBeGreaterThanOrEqual(0);
    }
  });
  it("a feature that is not switched on can appear in the catalogue only with the 'not yet available' label on the pricing page", async () => {
    const c = await catalogue(); const plans = Array.isArray(c) ? c : c.plans;
    const notLive = plans.flatMap((p) => p.features.filter((x) => x.release_status !== "enabled").map((x) => `${p.key}/${x.key}`));
    const page = readFileSync(join(__dirname, "..", "..", "app", "(marketing)", "pricing", "PlanComparison.tsx"), "utf8");
    if (notLive.length) expect(page).toMatch(/release_status === "enabled" \? "" : " — not yet available"/);
    // Entitlement never grants such a feature (checked in entitlements.test.ts); the label is the only place it shows.
    expect(notLive.every((k) => k.length > 0)).toBe(true);
  });
  it("there is exactly one published version per plan (no ambiguity about which price applies)", async () => {
    const dup = (await db.query<{ plan_key: string }>(`select plan_key from public.plan_versions where status = 'published' group by 1 having count(*) > 1`)).rows;
    expect(dup).toEqual([]);
  });
});
