/**
 * The whole customer journey, with the real database migrations and the real route code. Only two things are stand-ins:
 * Stripe (a local server that records what it is asked) and the browser session (a user id).
 *   website link -> plan hint -> verified account -> onboarding -> payment required (no trial) -> Stripe test checkout -> signed event -> verified activation
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";
import { INTERVALS, PRICE_ENV, SELF_SERVICE_PLANS, makeIntent, parseIntentParams, readIntent } from "@/lib/billing/plans";
import { signStripePayload } from "@/lib/billing/webhook";

const env: Record<string, unknown> = {};
let db: PGlite;
const session = { user: null as string | null };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

type RpcResult = { data: unknown; error: { code?: string; message: string } | null };
async function callRpc(role: "authenticated" | "service_role", user: string | null, fn: string, args: Record<string, unknown> = {}): Promise<RpcResult> {
  const keys = Object.keys(args);
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
  try {
    const r = await withRole(db, role, user, async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: "aal1" })]);
      return tx.query<{ r: unknown }>(sql, keys.map((k) => args[k]));
    });
    return { data: r.rows[0]?.r ?? null, error: null };
  } catch (e) { return { data: null, error: { code: (e as { code?: string }).code, message: (e as Error).message } }; }
}
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => ({ rpc: (fn: string, args?: Record<string, unknown>) => callRpc("service_role", null, fn, args) }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user ? { id: session.user } : null } }) },
    from: () => ({ select: () => ({ limit: () => ({ maybeSingle: async () => {
      if (!session.user) return { data: null };
      const rows = await withRole(db, "authenticated", session.user, (tx) => tx.query<{ org_id: string }>(`select org_id from public.memberships limit 1`));
      return { data: rows.rows[0] ?? null };
    } }) }) }),
    rpc: (fn: string, args?: Record<string, unknown>) => callRpc("authenticated", session.user, fn, args),
  }),
}));

import { POST as checkoutPOST } from "@/app/api/billing/checkout/route";
import { GET as statusGET } from "@/app/api/billing/status/route";
import { POST as webhookPOST } from "@/app/api/stripe/webhook/route";

interface Seen { path: string; method: string; form: URLSearchParams }
let orgOfExtra = "";
let stripe: http.Server; let seen: Seen[] = []; let sessions = 0;
const SECRET = "whsec_0123456789abcdef";
const origin = { origin: "https://app.example.test" };
let counter = 0;

beforeAll(async () => {
  db = await createDb();
  stripe = http.createServer((req, res) => {
    let raw = ""; req.on("data", (c) => (raw += c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", method: req.method ?? "", form: new URLSearchParams(raw) });
      res.writeHead(200, { "content-type": "application/json" });
      if (req.method === "GET" && /^\/v1\/subscriptions\/sub_/.test(req.url ?? "")) { res.end(JSON.stringify({ id: (req.url ?? "").split("/").pop(), status: "active", metadata: { org_id: orgOfExtra } })); return; }
      if (req.method === "DELETE") { res.end(JSON.stringify({ id: (req.url ?? "").split("/").pop(), status: "canceled" })); return; }
      sessions++;
      res.end(JSON.stringify({ id: `cs_test_${sessions}`, url: `https://checkout.stripe.com/c/pay/cs_test_${sessions}` }));
    });
  });
  await new Promise<void>((r) => stripe.listen(0, "127.0.0.1", r));
});
afterAll(async () => { stripe.close(); await db.close(); });
beforeEach(() => {
  seen = [];
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, {
    APP_URL: "https://app.example.test", STRIPE_SECRET_KEY: "sk_test_0123456789abcdef", STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_ALLOW_LIVE: false,
    STRIPE_API_BASE: `http://127.0.0.1:${(stripe.address() as AddressInfo).port}`,
    ...Object.fromEntries(SELF_SERVICE_PLANS.flatMap((p) => INTERVALS.map((i) => [PRICE_ENV[p][i], `price_${p}_${i}`]))),
  });
});

/** A verified manager account that has just finished e-mail verification, carrying the website's plan hint. */
async function verifiedAccount(plan: unknown, interval: unknown, hintAgeDays = 0) {
  const id = `eeeeeeee-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `journey${counter}@example.test`]);
  const choice = parseIntentParams(plan, interval);                                              // 1. /signup?plan=&interval= validated
  const stored = choice ? makeIntent(choice, new Date(Date.now() - hintAgeDays * 86_400_000)) : undefined;   // 2. kept with the account through verification
  const intent = readIntent(stored);                                                             // 3. read back at onboarding (expiry enforced)
  session.user = id;
  const r = await callRpc("authenticated", id, "create_organization_with_facility", {                // 4. onboarding provisions everything
    p_org_name: `Journey ${counter}`, p_facility_name: `Site ${counter}`, p_timezone: "Australia/Perth", p_overdue_hours: 12, p_plan: intent.plan, p_interval: intent.interval,
  });
  expect(r.error).toBeNull();
  return { id, intent, ...(r.data as { org_id: string; facility_id: string }) };
}
const status = async () => (await (await statusGET()).json()) as { ok: boolean; mode: string; status: { state: string; plan_key: string; interval: string | null; facilities: { asset_limit: number | null; active_assets: number }[] } };
const checkout = (plan: string, interval: string) =>
  checkoutPOST(new Request("https://app.example.test/api/billing/checkout", { method: "POST", body: JSON.stringify({ plan, interval }), headers: origin }) as never);
const send = (obj: object, secret = SECRET) => {
  const raw = JSON.stringify(obj);
  return webhookPOST(new Request("https://app.example.test/api/stripe/webhook", { method: "POST", body: raw, headers: { "stripe-signature": signStripePayload(raw, secret, Math.floor(Date.now() / 1000)) } }) as never);
};
const subEvent = (id: string, org: string, plan: string, st: string, interval: "month" | "year", created: number) => ({
  id, type: "customer.subscription.updated", created, livemode: false,
  data: { object: { id: `sub_${org.slice(0, 8)}`, customer: `cus_${org.slice(0, 8)}`, status: st, current_period_end: created + 2_592_000,
    metadata: { org_id: org, plan_key: plan, interval: interval === "year" ? "annual" : "monthly" }, items: { data: [{ plan: { interval } }] } } },
});
const addAsset = (org: string, fac: string, name: string) =>
  db.query(`insert into public.assets (org_id, facility_id, name, short_code, qr_token) values ($1, $2, $3, public._new_short_code($2), public._new_qr_token())`, [org, fac, name]);
const LIMITS = { starter: 10, professional: 30, business: 100 } as const;

describe("every plan and interval, from website link to verified activation", () => {
  for (const plan of SELF_SERVICE_PLANS) {
    for (const interval of INTERVALS) {
      it(`${plan} ${interval}`, async () => {
        const acct = await verifiedAccount(plan, interval);
        // No trial: the organisation waits for payment with the chosen plan noted, and nothing is usable yet.
        let s = await status();
        expect(s.mode).toBe("test");
        expect(s.status).toMatchObject({ state: "payment_required", plan_key: plan, interval, operational: false, setup_fee_due: true });
        expect(s.status.facilities[0]!.asset_limit).toBe(LIMITS[plan]);

        // Checkout: the server picks the price and organisation.
        const res = await checkout(plan, interval);
        expect(res.status).toBe(200);
        const form = seen.at(-1)!.form;
        expect(form.get("line_items[0][price]")).toBe(`price_${plan}_${interval}`);
        expect(form.get("client_reference_id")).toBe(acct.org_id);
        s = await status();
        expect(s.status.state).toBe("processing");                      // returning from checkout is NOT activation
        expect(s.status.plan_key).toBe(plan);
        expect((s.status as unknown as { operational: boolean }).operational).toBe(false);   // still locked until the provider confirms

        // The provider's signed event, built from the metadata we sent, is what activates.
        const meta = { plan: form.get("subscription_data[metadata][plan_key]")!, org: form.get("subscription_data[metadata][org_id]")! };
        const created = Math.floor(Date.now() / 1000) + 5;
        const ok = await send(subEvent(`evt_${acct.org_id}_1`, meta.org, meta.plan, "active", interval === "annual" ? "year" : "month", created));
        expect(await ok.json()).toMatchObject({ ok: true, outcome: "applied" });
        s = await status();
        expect(s.status).toMatchObject({ state: "active", plan_key: plan, interval, operational: true, setup_fee_due: false });
        expect(s.status.facilities[0]).toMatchObject({ asset_limit: LIMITS[plan], active_assets: 0 });

        // Exactly the plan's allowance, then rejected.
        const limit = LIMITS[plan];
        for (let i = 0; i < limit; i++) await addAsset(acct.org_id, acct.facility_id, `A${i}`);
        await expect(addAsset(acct.org_id, acct.facility_id, "One too many")).rejects.toThrow(new RegExp(`up to ${limit} active items`));

        // Replays and old events are harmless.
        expect(await (await send(subEvent(`evt_${acct.org_id}_1`, meta.org, meta.plan, "active", "month", created))).json()).toMatchObject({ outcome: "duplicate" });
        expect(await (await send(subEvent(`evt_${acct.org_id}_0`, meta.org, "starter", "canceled", "month", created - 100))).json()).toMatchObject({ outcome: "ignored_old" });
        expect((await status()).status.state).toBe("active");
      }, 30_000);
    }
  }
});

describe("failure and attack paths", () => {
  it("a cancelled or abandoned checkout activates nothing", async () => {
    const acct = await verifiedAccount("professional", "monthly");
    await checkout("professional", "monthly");
    // no event ever arrives
    await db.query(`update public.billing_checkouts set created_at = now() - interval '3 hours' where org_id = $1`, [acct.org_id]);
    expect((await status()).status).toMatchObject({ state: "payment_required", plan_key: "professional", operational: false });
    // A second attempt expires the first, unfinished checkout link, so the customer can never end up paying twice.
    seen = [];
    expect((await checkout("professional", "monthly")).status).toBe(200);
    expect(seen.map((x) => x.path)).toEqual([expect.stringMatching(/^\/v1\/checkout\/sessions\/cs_test_\d+\/expire$/), "/v1/checkout/sessions"]);
  });
  it("an event with a wrong signature, or a stale one, changes nothing", async () => {
    const acct = await verifiedAccount("business", "monthly");
    const forged = await send(subEvent("evt_forged", acct.org_id, "business", "active", "month", Math.floor(Date.now() / 1000)), "whsec_attacker_attacker_attacker");
    expect(forged.status).toBe(400);
    expect((await status()).status.state).toBe("payment_required");
  });
  it("an event for one organisation never changes another, and an unknown organisation is ignored", async () => {
    const a = await verifiedAccount("starter", "monthly");
    const b = await verifiedAccount("starter", "monthly");
    session.user = a.id;
    await send(subEvent("evt_a_up", a.org_id, "business", "active", "month", Math.floor(Date.now() / 1000) + 5));
    expect((await status()).status).toMatchObject({ state: "active", plan_key: "business" });
    session.user = b.id;
    expect((await status()).status).toMatchObject({ state: "payment_required", plan_key: "starter" });
    const ghost = await send(subEvent("evt_ghost", "99999999-9999-4999-8999-999999999999", "business", "active", "month", Math.floor(Date.now() / 1000)));
    expect(await ghost.json()).toMatchObject({ outcome: "ignored_unknown_org" });
  });
  it("a manager who is not the billing owner cannot start checkout", async () => {
    const owner = await verifiedAccount("starter", "monthly");
    const viewer = `eeeeeeee-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
    await db.query(`insert into auth.users (id, email) values ($1, 'viewer@example.test')`, [viewer]);
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'viewer')`, [viewer, owner.org_id]);
    session.user = viewer;
    const res = await checkout("business", "annual");
    expect(res.status).toBe(403);
    expect(seen).toHaveLength(0);
  });
  it("a signed-out visitor gets 401 and nothing is created", async () => {
    session.user = null;
    expect((await checkout("starter", "monthly")).status).toBe(401);
    expect((await statusGET()).status).toBe(401);
  });
  it("tampered, internal or expired plan hints fall back to Essential awaiting payment, never an error or an unlimited account", async () => {
    for (const [plan, interval, age] of [["pilot", "monthly", 0], ["enterprise", "annual", 0], ["../../x", "monthly", 0], ["business", "annual", 30]] as const) {
      const acct = await verifiedAccount(plan, interval, age);
      expect(acct.intent).toMatchObject({ plan: "starter", interval: "monthly" });
      expect((await status()).status).toMatchObject({ state: "payment_required", plan_key: "starter" });
    }
  });
  it("a second subscription for an organisation that is already paying is recorded, not applied (no double billing state)", async () => {
    const acct = await verifiedAccount("starter", "monthly");
    const t = Math.floor(Date.now() / 1000) + 10;
    await send(subEvent("evt_d1", acct.org_id, "starter", "active", "month", t));
    const other = subEvent("evt_d2", acct.org_id, "business", "active", "month", t + 1);
    (other.data.object as { id: string }).id = "sub_second_one";
    orgOfExtra = acct.org_id;
    const r = await (await send(other)).json();
    expect(r.outcome).toBe("duplicate_subscription");
    // the extra subscription is cancelled at the provider (and only that one), so the customer is not billed twice
    expect(seen.filter((x) => x.method === "DELETE").map((x) => x.path)).toEqual(["/v1/subscriptions/sub_second_one"]);
    expect((await status()).status).toMatchObject({ state: "active", plan_key: "starter" });
  });
  it("payment failure, grace and recovery are driven by verified events and never remove a suspension", async () => {
    const acct = await verifiedAccount("professional", "monthly");
    let t = Math.floor(Date.now() / 1000) + 10;
    await send(subEvent("evt_f1", acct.org_id, "professional", "active", "month", t++));
    await send(subEvent("evt_f2", acct.org_id, "professional", "past_due", "month", t++));
    expect((await status()).status.state).toBe("past_due_grace");
    await send(subEvent("evt_f3", acct.org_id, "professional", "active", "month", t++));
    expect((await status()).status.state).toBe("active");
    await db.query(`update public.org_billing set status = 'suspended', suspended_at = now() where org_id = $1`, [acct.org_id]);
    await send(subEvent("evt_f4", acct.org_id, "professional", "active", "month", t++));   // a payment arrives...
    expect((await status()).status.state).toBe("suspended");                                // ...but the suspension stays
    await expect(addAsset(acct.org_id, acct.facility_id, "blocked")).rejects.toThrow(/suspended/);
    const op = "dddddddd-0000-4000-8000-0000000000e1";
    await db.query(`insert into auth.users (id, email) values ($1, 'op@example.test')`, [op]);
    await db.query(`insert into public.platform_admins (user_id) values ($1)`, [op]);
    await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [op]);
    const lift = await withRole(db, "authenticated", op, async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: op, aal: "aal2" })]);
      return tx.query(`select public.platform_set_suspension($1, false, 'Reviewed and cleared')`, [acct.org_id]);
    });
    expect(lift.rows).toHaveLength(1);
    expect((await status()).status.state).toBe("active");
    await addAsset(acct.org_id, acct.facility_id, "allowed again");
  });
});
