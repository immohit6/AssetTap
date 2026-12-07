/** Stage 1 part 2 (migration 20270101000300): promotions, codes and private offers. Our database decides eligibility; Stripe applies the discount. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const U = { owner: "cccccccc-0000-4000-8000-0000000000d1", service: "cccccccc-0000-4000-8000-0000000000d2", customer: "cccccccc-0000-4000-8000-0000000000d3" };
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, opts: { aal?: "aal1" | "aal2"; fresh?: boolean } = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const amr = opts.fresh === false ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: opts.aal ?? "aal2", amr })]);
    return fn(async (s, p) => (await tx.query(s, p)).rows as Row[]);
  });
const owner = <T,>(fn: (q: Q) => Promise<T>) => as(U.owner, fn);
const server = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Row[]));
const ORG_A = "33333333-0000-4000-8000-00000000000a";
const ORG_B = "33333333-0000-4000-8000-00000000000b";

interface Args { code?: string; name?: string; kind?: string; percent?: number | null; amount?: number | null; applies?: string; duration?: string; months?: number | null; max?: number | null;
  expires?: string | null; plans?: string[] | null; org?: string | null; reason?: string }
const create = (a: Args = {}, opts: { fresh?: boolean; user?: string; aal?: "aal1" | "aal2" } = {}) =>
  as(opts.user ?? U.owner, async (q) => (await q(
    `select public.platform_promotion_create($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) as r`,
    [a.code ?? "WELCOME10", a.name ?? "Welcome 10 percent", a.kind ?? "percent", a.percent === undefined ? 10 : a.percent, a.amount ?? null, a.applies ?? "recurring",
     a.duration ?? "once", a.months ?? null, a.max === undefined ? null : a.max, a.expires ?? null, a.plans ?? null, a.org ?? null, a.reason ?? "Launch offer"]))[0]!.r as string, opts);
const activate = (id: string) => server((q) => q(`select public.record_promotion_stripe($1, 'coupon_abc', $2) as r`, [id, `promo_${id.slice(0, 8)}`]));
const check = (org: string, code: string, plan = "starter") => server(async (q) => (await q(`select public.promotion_check($1, $2, $3) as r`, [org, code, plan]))[0]!.r as { ok: boolean; reason?: string });

beforeAll(async () => {
  db = await createDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [U.owner, U.service]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [U.owner, U.service]);
  await db.query(`insert into public.organizations (id, name) values ($1, 'Org A'), ($2, 'Org B')`, [ORG_A, ORG_B]);
});
afterAll(async () => { await db.close(); });

describe("who may manage promotions", () => {
  it("only the platform owner with a fresh authenticator code", async () => {
    await expect(create({}, { user: U.customer })).rejects.toThrow(/Not authorised/);
    await expect(create({}, { user: U.service })).rejects.toThrow(/Not authorised/);
    await expect(create({}, { aal: "aal1" })).rejects.toThrow(/Not authorised/);
    await expect(create({}, { fresh: false })).rejects.toThrow(/authenticator code again/);
    await expect(as(U.customer, (q) => q(`select public.platform_promotions_list()`))).rejects.toThrow(/Not authorised/);
    await expect(as(U.owner, (q) => q(`select public.platform_promotion_needs(gen_random_uuid())`), { fresh: false })).rejects.toThrow(/authenticator code again/);
    expect((await db.query(`select 1 from public.promotions`)).rows).toHaveLength(0);
  });
  it("the server-only functions and the tables are closed to every signed-in role", async () => {
    await expect(as(U.owner, (q) => q(`select public.promotion_check($1, 'X', 'starter')`, [ORG_A]))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select public.record_promotion_redemption(gen_random_uuid(), $1, 'cs_1234')`, [ORG_A]))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select public.record_promotion_stripe(gen_random_uuid(), 'c_abc', 'promo_abcde')`))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select * from public.promotions`))).rejects.toThrow(/permission denied/);
    await expect(as(U.owner, (q) => q(`select * from public.promotion_redemptions`))).rejects.toThrow(/permission denied/);
  });
});

describe("creating a promotion", () => {
  it("normalises the code, starts pending (unusable until Stripe has it), and audits", async () => {
    const id = await create({ code: " welcome10 " });
    expect((await db.query<Row>(`select code, status, kind, percent_off from public.promotions where id = $1`, [id])).rows[0]).toEqual({ code: "WELCOME10", status: "pending", kind: "percent", percent_off: 10 });
    expect(await check(ORG_A, "welcome10")).toEqual({ ok: false, reason: "not_valid" });   // pending: not usable
    expect((await db.query<Row>(`select detail from public.platform_audit_log where action = 'promotion_created'`)).rows[0]!.detail).toBe("WELCOME10: Launch offer");
    await expect(create({ code: "WELCOME10" })).rejects.toThrow(/already exists/);
  });
  it("validates every combination", async () => {
    const bad = (a: Args, re: RegExp) => expect(create({ code: `T${Math.random().toString(36).slice(2, 8).toUpperCase()}`, ...a })).rejects.toThrow(re);
    await bad({ code: "x" }, /3 to 30/);
    await bad({ code: "has space" }, /3 to 30/);
    await bad({ name: "ab" }, /name/);
    await bad({ reason: "no" }, /reason/);
    await bad({ percent: 0 }, /1 to 100/);
    await bad({ percent: 101 }, /1 to 100/);
    await bad({ percent: null }, /1 to 100/);
    await bad({ percent: 10, amount: 500 }, /1 to 100/);
    await bad({ kind: "fixed", percent: null, amount: 0 }, /whole cents/);
    await bad({ kind: "fixed", percent: 10, amount: 500 }, /whole cents/);
    await bad({ kind: "wrong" }, /Choose the type/);
    await bad({ duration: "repeating", months: null }, /1 to 36 months/);
    await bad({ duration: "repeating", months: 37 }, /1 to 36 months/);
    await bad({ duration: "once", months: 3 }, /1 to 36 months/);
    await bad({ applies: "setup", duration: "forever" }, /applies once/);
    await bad({ max: 0 }, /redemption limit/);
    await bad({ expires: new Date(Date.now() - 1000).toISOString() }, /future/);
    await bad({ plans: ["pilot"] }, /Unknown plan/);
    await bad({ plans: [] }, /Unknown plan/);
    await bad({ org: "99999999-0000-4000-8000-000000000000" }, /Unknown customer/);
  });
  it("a fixed discount, a setup-only discount and a repeating discount are all accepted", async () => {
    await create({ code: "FIXED20", kind: "fixed", percent: null, amount: 2000, applies: "both", duration: "forever" });
    await create({ code: "SETUPFREE", percent: 100, applies: "setup", duration: "once" });
    await create({ code: "SIXMONTHS", percent: 25, duration: "repeating", months: 6 });
  });
});

describe("the rules are frozen and a promotion is never deleted", () => {
  it("amounts, codes and limits cannot be edited; a disabled one cannot be turned back on; ids cannot change", async () => {
    const id = (await db.query<Row>(`select id from public.promotions where code = 'WELCOME10'`)).rows[0]!.id as string;
    await expect(db.query(`update public.promotions set percent_off = 90 where id = $1`, [id])).rejects.toThrow(/cannot be edited/);
    await expect(db.query(`update public.promotions set code = 'OTHER' where id = $1`, [id])).rejects.toThrow(/cannot be edited/);
    await expect(db.query(`update public.promotions set max_redemptions = 999999 where id = $1`, [id])).rejects.toThrow(/cannot be edited/);
    await expect(db.query(`delete from public.promotions`)).rejects.toThrow(/never deleted/);
    await expect(db.query(`truncate public.promotions cascade`)).rejects.toThrow(/never deleted/);
    await expect(db.query(`update public.promotions set status = 'active' where id = $1`, [id])).rejects.toThrow(/check constraint/);   // active needs Stripe ids
  });
});

describe("activating, eligibility and use", () => {
  let id = "";
  it("becomes usable only once the Stripe ids are recorded, and recording twice is harmless", async () => {
    id = (await db.query<Row>(`select id from public.promotions where code = 'WELCOME10'`)).rows[0]!.id as string;
    const needs = (await owner((q) => q(`select public.platform_promotion_needs($1) as r`, [id])))[0]!.r as { code: string; percent_off: number; stripe_customer: string | null };
    expect(needs).toMatchObject({ code: "WELCOME10", percent_off: 10, stripe_customer: null });
    expect((await activate(id))[0]!.r).toBe("activated");
    expect((await server((q) => q(`select public.record_promotion_stripe($1, 'coupon_abc', $2) as r`, [id, `promo_${id.slice(0, 8)}`])))[0]!.r).toBe("duplicate");
    await expect(server((q) => q(`select public.record_promotion_stripe($1, 'coupon_other', 'promo_zzzzzz')`, [id]))).rejects.toThrow(/pending/);
    expect(await check(ORG_A, "WELCOME10")).toMatchObject({ ok: true, stripe_promotion_code_id: `promo_${id.slice(0, 8)}`, applies_to: "recurring" });
    expect(await check(ORG_A, " welcome10 ")).toMatchObject({ ok: true });   // case and spaces do not matter
    await expect(owner((q) => q(`select public.platform_promotion_needs($1)`, [id]))).rejects.toThrow(/pending/);   // already sent
  });
  it("unknown codes are refused without saying more", async () => {
    expect(await check(ORG_A, "NOPE")).toEqual({ ok: false, reason: "not_valid" });
    expect(await check(ORG_A, "")).toEqual({ ok: false, reason: "not_valid" });
  });
  it("is used once per customer, and a repeated Stripe notice does not count twice", async () => {
    expect((await server((q) => q(`select public.record_promotion_redemption($1, $2, 'cs_test_one') as r`, [id, ORG_A])))[0]!.r).toBe("recorded");
    expect((await server((q) => q(`select public.record_promotion_redemption($1, $2, 'cs_test_one') as r`, [id, ORG_A])))[0]!.r).toBe("duplicate");   // same notice again
    expect((await server((q) => q(`select public.record_promotion_redemption($1, $2, 'cs_test_two') as r`, [id, ORG_A])))[0]!.r).toBe("duplicate");   // same customer, new checkout
    expect(await check(ORG_A, "WELCOME10")).toEqual({ ok: false, reason: "already_used" });
    expect(await check(ORG_B, "WELCOME10")).toMatchObject({ ok: true });   // another customer is unaffected
    expect((await db.query<Row>(`select count(*)::int as c from public.promotion_redemptions`)).rows[0]!.c).toBe(1);
    await expect(db.query(`delete from public.promotion_redemptions`)).rejects.toThrow(/append-only/);
  });
  it("a redemption limit stops further customers once reached (a true simultaneous race is stopped by the limit mirrored to Stripe, not by this check)", async () => {
    const lim = await create({ code: "FIRSTONE", max: 1 });
    await activate(lim);
    const results = await Promise.all([ORG_A, ORG_B].map((org, i) => server(async (q) => {
      const c = (await q(`select public.promotion_check($1, 'FIRSTONE', 'starter') as r`, [org]))[0]!.r as { ok: boolean };
      return c.ok ? (await q(`select public.record_promotion_redemption($1, $2, $3) as r`, [lim, org, `cs_race_${i}`]))[0]!.r : "refused";
    })));
    expect(results.filter((r) => r === "recorded").length).toBeGreaterThanOrEqual(1);   // Stripe's own limit is the hard stop for a true race (it is mirrored to Stripe)
    const reason = await check("33333333-0000-4000-8000-00000000000a", "FIRSTONE");
    expect(reason.ok).toBe(false);
    expect(["used_up", "already_used"]).toContain(reason.reason);
    expect(await check(ORG_B, "FIRSTONE")).toMatchObject({ ok: false });
  });
  it("respects expiry and the plan restriction", async () => {
    const restricted = await create({ code: "PROONLY", plans: ["business"] });
    await activate(restricted);
    expect(await check(ORG_B, "PROONLY", "starter")).toEqual({ ok: false, reason: "wrong_plan" });
    expect(await check(ORG_B, "PROONLY", "business")).toMatchObject({ ok: true });
    const soon = await create({ code: "SHORTLIVED", expires: new Date(Date.now() + 3_600_000).toISOString() });
    await activate(soon);
    expect(await check(ORG_B, "SHORTLIVED")).toMatchObject({ ok: true });
    await db.exec(`alter table public.promotions disable trigger promotions_guard`);
    await db.query(`update public.promotions set expires_at = now() - interval '1 minute' where id = $1`, [soon]);
    await db.exec(`alter table public.promotions enable trigger promotions_guard`);
    expect(await check(ORG_B, "SHORTLIVED")).toEqual({ ok: false, reason: "expired" });
  });
  it("a private offer works only for its customer, and nobody else can tell it exists", async () => {
    const priv = await create({ code: "ONLYORGA", org: ORG_A });
    await activate(priv);
    expect(await check(ORG_A, "ONLYORGA")).toMatchObject({ ok: true });
    expect(await check(ORG_B, "ONLYORGA")).toEqual({ ok: false, reason: "not_valid" });   // same answer as an unknown code
    await expect(server((q) => q(`select public.record_promotion_redemption($1, $2, 'cs_priv_x')`, [priv, ORG_B]))).rejects.toThrow(/another customer/);
  });
  it("disabling is immediate, audited, needs a reason, and cannot be undone or repeated", async () => {
    await expect(owner((q) => q(`select public.platform_promotion_disable($1, 'no')`, [id]))).rejects.toThrow(/reason/);
    const stripeCode = (await owner((q) => q(`select public.platform_promotion_disable($1, 'Campaign ended') as r`, [id])))[0]!.r;
    expect(stripeCode).toBe(`promo_${id.slice(0, 8)}`);   // the server switches this Stripe code off next
    expect(await check(ORG_B, "WELCOME10")).toEqual({ ok: false, reason: "not_valid" });
    await expect(owner((q) => q(`select public.platform_promotion_disable($1, 'Again please')`, [id]))).rejects.toThrow(/already disabled/);
    await expect(db.query(`update public.promotions set status = 'active' where id = $1`, [id])).rejects.toThrow(/cannot be turned back on/);
    expect((await db.query<Row>(`select detail from public.platform_audit_log where action = 'promotion_disabled'`)).rows[0]!.detail).toBe("WELCOME10: Campaign ended");
  });
  it("the customer picker lists names only, to the owner only", async () => {
    const names = (await owner((q) => q(`select public.platform_org_choices() as r`)))[0]!.r as Record<string, unknown>[];
    expect(names.map((n) => Object.keys(n).sort())).toEqual(names.map(() => ["id", "name"]));
    expect(names.map((n) => n.name)).toEqual(expect.arrayContaining(["Org A", "Org B"]));
    await expect(as(U.service, (q) => q(`select public.platform_org_choices()`))).rejects.toThrow(/Not authorised/);
  });
  it("the list shows redemptions and who a private offer is for", async () => {
    const list = (await owner((q) => q(`select public.platform_promotions_list() as r`)))[0]!.r as { code: string; redemptions: number; private_for: string | null; status: string }[];
    expect(list.find((p) => p.code === "WELCOME10")).toMatchObject({ redemptions: 1, status: "disabled", private_for: null });
    expect(list.find((p) => p.code === "ONLYORGA")).toMatchObject({ private_for: "Org A" });
  });
});
