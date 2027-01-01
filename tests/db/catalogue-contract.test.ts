import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb } from "./helpers";
import { parsePublicCatalogue } from "@/lib/billing/public-catalogue";

/** Commercial launch programme, P0: the public catalogue contract, at the database. */
let db: PGlite;
beforeAll(async () => { db = await createDb(); });
afterAll(async () => { await db.close(); });

type Plan = { key: string; version: number; status: string; display_order: number; monthly_cents: number; setup_fee_cents: number; active_assets_per_facility: number | null; assets_unlimited: boolean; effective_from: string | null; features: unknown[] };
const catalogue = async (d: PGlite = db) => (await d.query<{ r: { plans: Plan[] } }>(`select public.get_plan_catalogue() as r`)).rows[0]!.r;
const keys = async (d: PGlite = db) => (await catalogue(d)).plans.map((p) => p.key);
/** Scenarios that change the plans run on their own throw-away database so they cannot affect each other. */
const alone = async (fn: (d: PGlite) => Promise<void>) => { const d = await createDb(); try { await fn(d); } finally { await d.close(); } };
/** Wrap what the route adds around the database answer so the contract parser sees the same shape the website receives. */
const asApi = async (d: PGlite = db) => { const c = await catalogue(d); return { ok: true, currency: "AUD", tax: "exclusive", mode: "enquiry", catalogue_version: 1, trial_days: 0, grace_days: 7, trial_requires_card: false, plans: c.plans }; };

describe("what the catalogue lists", () => {
  it("lists the three public plans in the database's order, each with status, display order, effective date, setup fee and limit", async () => {
    const c = await catalogue();
    expect(c.plans.map((p) => p.key)).toEqual(["starter", "professional", "business"]);
    for (const p of c.plans) {
      expect(p.status).toBe("published");
      expect(typeof p.display_order).toBe("number");
      expect(p.effective_from).toBeTruthy();
      expect(Number.isInteger(p.setup_fee_cents)).toBe(true);
      expect(typeof p.assets_unlimited).toBe("boolean");
    }
    expect(c.plans.map((p) => p.display_order)).toEqual([...c.plans.map((p) => p.display_order)].sort((a, b) => a - b));
  });
  it("the answer passes the contract the website validates against", async () => {
    expect(parsePublicCatalogue(await asApi())).not.toBeNull();
  });
  it("private plans (pilot, enterprise) never appear", async () => {
    expect(await keys()).not.toContain("pilot");
    expect(await keys()).not.toContain("enterprise");
  });
  it("a draft or scheduled version is never shown: the published version's prices are", async () => {
    const before = (await catalogue()).plans.find((p) => p.key === "starter")!;
    // The seeded catalogue already carries an unpublished next version for each plan; make its numbers obviously different.
    const open = await db.query(`update public.plan_versions set monthly_cents = monthly_cents + 5000, setup_fee_cents = 9900 where plan_key = 'starter' and status in ('draft', 'scheduled') returning version`);
    expect(open.rows.length, "expected an unpublished version to exist for this check").toBe(1);
    const after = (await catalogue()).plans.find((p) => p.key === "starter")!;
    expect(after.monthly_cents).toBe(before.monthly_cents);
    expect(after.setup_fee_cents).toBe(before.setup_fee_cents);
    expect(after.version).toBe(before.version);
  });
  it("a plan with no published version is absent instead of half-listed", () => alone(async (d) => {
    await d.query(`update public.plan_versions set status = 'retired' where plan_key = 'business' and status = 'published'`);
    expect(await keys(d)).toEqual(["starter", "professional"]);
    expect(parsePublicCatalogue(await asApi(d))).not.toBeNull();       // one to three plans is a valid catalogue
  }));
  it("an archived public plan is never listed", () => alone(async (d) => {
    await d.query(`update public.plans set archived_at = now() where key = 'professional'`);
    expect(await keys(d)).toEqual(["starter", "business"]);
  }));
  it("the owner portal's preview uses the same projection as the public catalogue", () => alone(async (d) => {
    const pub = (await catalogue(d)).plans.find((p) => p.key === "business")!;
    const viaEntry = (await d.query<{ e: Plan }>(`select public._plan_catalogue_entry('business') as e`)).rows[0]!.e;
    expect(viaEntry).toEqual(pub);
  }));
  it("the display order comes from the database: swapping it changes the order, and the contract keeps it", () => alone(async (d) => {
    await d.query(`update public.plans set sort_order = case key when 'starter' then 30 when 'professional' then 20 else 10 end where key in ('starter', 'professional', 'business')`);
    expect(await keys(d)).toEqual(["business", "professional", "starter"]);
    expect(parsePublicCatalogue(await asApi(d))!.plans.map((p) => p.key)).toEqual(["business", "professional", "starter"]);
  }));
  it("an unlimited public plan shows a null limit and the unlimited flag, and the contract accepts it", () => alone(async (d) => {
    await d.query(`update public.plans set max_assets = null where key = 'business'`);
    const b = (await catalogue(d)).plans.find((p) => p.key === "business")!;
    expect(b.active_assets_per_facility).toBeNull();
    expect(b.assets_unlimited).toBe(true);
    expect(parsePublicCatalogue(await asApi(d))).not.toBeNull();
  }));
});
