/**
 * Billing sender, "send a test email" authorisation, and customers' promotional-email choice (migration 20270119000300).
 * Two unrelated organisations are present and every role is tried.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
const OP = "dddddddd-0000-4000-8000-0000000000e1";   // platform owner
const SA = "dddddddd-0000-4000-8000-0000000000e2";   // platform service administrator
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const now = () => Math.floor(Date.now() / 1000);
type Q = (sql: string, p?: unknown[]) => Promise<Json[]>;
const asUser = <T,>(user: string, fn: (q: Q) => Promise<T>, fresh = true) =>
  withRole(db, "authenticated", user, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: "aal2", amr: [{ method: "totp", timestamp: fresh ? now() : now() - 3600 }] })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Json[]);
  });
const asServer = <T,>(fn: (q: Q) => Promise<T>) => withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Json[]));
const rows = async (sql: string, p: unknown[] = []) => (await db.query<Json>(sql, p)).rows;
const set = (patch: Json, user = OP, fresh = true) => asUser(user, async (q) => (await q(`select public.platform_set_company_profile($1::jsonb) as r`, [JSON.stringify(patch)]))[0]!.r as Json, fresh);
const requestTest = (stream: string, user = OP, fresh = true) => asUser(user, async (q) => (await q(`select public.platform_email_test_request($1) as r`, [stream]))[0]!.r as string, fresh);

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const [id, e] of [[OP, "owner"], [SA, "service"]]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${e}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [OP, SA]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [OP, SA]);
});
afterAll(async () => { await db.close(); });

describe("billing sender", () => {
  it("is saved with a name, validated, private, and offered to the server's contact reader", async () => {
    await set({ billing_email: "Billing@AssetTap.com.au", billing_name: "Asset Tap billing", public_fields: ["sales_email"] });
    const c = await asServer(async (q) => (await q(`select public.company_contacts() as r`))[0]!.r as Json);
    expect(c).toMatchObject({ billing_email: "billing@assettap.com.au", billing_name: "Asset Tap billing" });
    const pub = await asServer(async (q) => (await q(`select public.public_company_profile() as r`))[0]!.r as Json);
    expect(pub).not.toHaveProperty("billing_email");
    expect(pub).not.toHaveProperty("billing_name");
    await expect(set({ billing_email: "nope" })).rejects.toThrow(/valid email/);
    await expect(set({ billing_name: "<b>x</b>" })).rejects.toThrow(/cannot contain/);
    await expect(set({ public_fields: ["billing_email"] })).rejects.toThrow(/violates check/);
  });
  it("only the owner, with a fresh code, can change it", async () => {
    for (const [who, user] of [["org A", f.a.userId], ["org B", f.b.userId], ["service admin", SA]] as const) await expect(set({ billing_email: "x@y.com" }, user), who).rejects.toThrow(/Not authorised/);
    await expect(set({ billing_email: "x@y.com" }, OP, false)).rejects.toThrow(/authenticator code/);
  });
});

describe("send a test email: authorisation only", () => {
  it("returns the owner's OWN address, whatever else is going on, and audits it", async () => {
    expect(await requestTest("staff")).toBe("owner@example.test");
    for (const s of ["admin", "billing", "promotion"]) expect(await requestTest(s)).toBe("owner@example.test");
    const a = await rows(`select detail, new_value, actor_user_id from public.platform_audit_log where action = 'email_test_requested' order by id`);
    expect(a.map((r) => r.detail)).toEqual(["staff", "admin", "billing", "promotion"]);
    expect(a[0]).toMatchObject({ new_value: "to the owner only", actor_user_id: OP });
  });
  it("nobody else can ask for one: not visitors, customers of either organisation, a service administrator or the server", async () => {
    for (const [who, run] of [
      ["anon", () => withRole(db, "anon", null, (tx) => tx.query(`select public.platform_email_test_request('staff')`))],
      ["org A", () => requestTest("staff", f.a.userId)], ["org B", () => requestTest("staff", f.b.userId)], ["service admin", () => requestTest("staff", SA)],
      ["server", () => asServer((q) => q(`select public.platform_email_test_request('staff')`))],
    ] as const) await expect(run(), who).rejects.toThrow(/Not authorised|permission denied/);
  });
  it("needs a fresh authenticator code and a known type of email", async () => {
    await expect(requestTest("staff", OP, false)).rejects.toThrow(/authenticator code/);
    for (const bad of ["", "all", "STAFF", "staff; drop table x", "marketing"]) await expect(requestTest(bad), bad).rejects.toThrow(/Unknown email type/);
    await expect(asUser(OP, (q) => q(`select public.platform_email_test_request(null)`))).rejects.toThrow(/Unknown email type/);
  });
  it("is limited to 10 an hour", async () => {
    await db.query(`delete from public.platform_audit_log where action = 'email_test_requested'`).catch(() => undefined);   // the log is append-only: if this is refused, count what is there
    const used = Number((await rows(`select count(*) n from public.platform_audit_log where action = 'email_test_requested'`))[0]!.n);
    for (let i = used; i < 10; i++) await requestTest("staff");
    await expect(requestTest("staff")).rejects.toThrow(/Too many test emails/);
  });
});

describe("promotional email choice", () => {
  it("nobody is subscribed until they say so", async () => {
    expect(await asUser(f.a.userId, async (q) => (await q(`select public.my_marketing_status() as r`))[0]!.r as Json)).toMatchObject({ subscribed: false });
    expect(await asServer(async (q) => (await q(`select public.marketing_is_subscribed($1) as r`, [f.a.userId]))[0]!.r)).toBe(false);
    expect(await asServer(async (q) => (await q(`select public.marketing_is_subscribed($1) as r`, ["99999999-0000-4000-8000-000000000000"]))[0]!.r)).toBe(false);
  });
  it("a person can subscribe and unsubscribe, and only changes are recorded", async () => {
    const set1 = (v: boolean, u = f.a.userId) => asUser(u, async (q) => (await q(`select public.my_marketing_set($1) as r`, [v]))[0]!.r as boolean);
    expect(await set1(false)).toBe(false);          // never subscribed, still not: nothing recorded
    expect(await set1(true)).toBe(true);
    expect(await set1(true)).toBe(false);           // already subscribed: nothing recorded
    expect(await asServer(async (q) => (await q(`select public.marketing_is_subscribed($1) as r`, [f.a.userId]))[0]!.r)).toBe(true);
    expect(await set1(false)).toBe(true);
    const ev = await rows(`select subscribed, source from public.marketing_consent_events where user_id = $1 order by id`, [f.a.userId]);
    expect(ev).toEqual([{ subscribed: true, source: "settings" }, { subscribed: false, source: "settings" }]);
  });
  it("one person's choice never touches another's, in another organisation", async () => {
    await asUser(f.a.userId, (q) => q(`select public.my_marketing_set(true)`));
    expect(await asUser(f.b.userId, async (q) => (await q(`select public.my_marketing_status() as r`))[0]!.r as Json)).toMatchObject({ subscribed: false });
    await asUser(f.b.userId, (q) => q(`select public.my_marketing_set(false)`));
    expect(await asServer(async (q) => (await q(`select public.marketing_is_subscribed($1) as r`, [f.a.userId]))[0]!.r)).toBe(true);
  });
  it("the unsubscribe link only turns it off, is safe to repeat, and ignores unknown people", async () => {
    const unsub = (u: string | null) => asServer(async (q) => (await q(`select public.marketing_unsubscribe($1) as r`, [u]))[0]!.r as boolean);
    expect(await unsub(f.a.userId)).toBe(true);
    expect(await unsub(f.a.userId)).toBe(false);
    expect(await unsub("99999999-0000-4000-8000-000000000000")).toBe(false);
    expect(await unsub(null)).toBe(false);
    expect(await asServer(async (q) => (await q(`select public.marketing_is_subscribed($1) as r`, [f.a.userId]))[0]!.r)).toBe(false);
    expect((await rows(`select source from public.marketing_consent_events where user_id = $1 order by id desc limit 1`, [f.a.userId]))[0]!.source).toBe("unsubscribe_link");
    expect(await rows(`select 1 from public.marketing_consent_events where user_id = '99999999-0000-4000-8000-000000000000'`)).toEqual([]);
  });
  it("the history can never be edited or deleted, and the tables are closed to every role", async () => {
    await expect(db.query(`update public.marketing_consent_events set subscribed = true`)).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.marketing_consent_events`)).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.marketing_consent_events`)).rejects.toThrow(/append-only/);
    for (const t of ["marketing_consent", "marketing_consent_events"])
      for (const [role, user] of [["anon", null], ["authenticated", f.a.userId], ["service_role", null]] as const)
        await expect(withRole(db, role, user, (tx) => tx.query(`select * from public.${t}`)), `${role} ${t}`).rejects.toThrow(/permission denied/);
  });
  it("the server-only functions refuse customers and visitors", async () => {
    for (const fn of ["marketing_unsubscribe($1)", "marketing_is_subscribed($1)"])
      for (const [role, user] of [["anon", null], ["authenticated", f.a.userId]] as const)
        await expect(withRole(db, role, user, (tx) => tx.query(`select public.${fn}`, [f.b.userId])), `${role} ${fn}`).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.my_marketing_status()`))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "service_role", null, (tx) => tx.query(`select public.my_marketing_set(true)`))).rejects.toThrow(/permission denied/);
  });
  it("deleting a person removes their current choice but not the anonymous history", async () => {
    await asUser(f.b.userId, (q) => q(`select public.my_marketing_set(true)`));
    await db.query(`delete from public.marketing_consent where user_id = $1`, [f.b.userId]);
    expect((await rows(`select count(*)::int n from public.marketing_consent_events where user_id = $1`, [f.b.userId]))[0]!.n).toBeGreaterThan(0);
  });
});
