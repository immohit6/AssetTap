/**
 * Stage 3 part 2b (migration 20270103000300): fault categories. Owner-managed list, never deleted, the server-only read staff pages use,
 * limits, the append-only history. The staff action function itself is untouched (checked by the existing action tests).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const U = { owner: "ffffffff-0000-4000-8000-0000000000f1", service: "ffffffff-0000-4000-8000-0000000000f2", cust: "ffffffff-0000-4000-8000-0000000000f3" };
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, opts: { fresh?: boolean } = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const amr = opts.fresh === false ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: "aal2", amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]);
  });
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
const save = (key: string | null, label: string, active = true, sort = 100, opts: { fresh?: boolean; user?: string } = {}) =>
  as(opts.user ?? U.owner, async (q) => (await q(`select public.platform_fault_category_save($1, $2, $3, $4, 'Tidying the list') as k`, [key, label, active, sort]))[0]!.k as string, opts);
const staffList = () => withRole(db, "service_role", null, async (tx) => ((await tx.query(`select public.fault_categories_active() as r`)).rows[0] as { r: { key: string; label: string }[] }).r);

beforeAll(async () => {
  db = await createDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [U.owner, U.service]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [U.owner, U.service]);
});
afterAll(async () => { await db.close(); });

describe("the starting list and who can read it", () => {
  it("starts with six everyday categories, in order", async () => {
    const list = await staffList();
    expect(list.map((c) => c.label)).toEqual(["Will not turn on", "Damaged", "Battery problem", "Screen or display", "Missing part", "Something else"]);
  });
  it("the staff read is for the service role only", async () => {
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.fault_categories_active()`)), /permission denied/);
    await refuses(() => as(U.cust, (q) => q(`select public.fault_categories_active()`)), /permission denied/);
  });
  it("tables are closed to every app role", async () => {
    for (const t of ["fault_categories", "fault_category_events"]) {
      await refuses(() => as(U.owner, (q) => q(`select * from public.${t}`)), /permission denied/);
      await refuses(() => withRole(db, "service_role", null, (tx) => tx.query(`select * from public.${t}`)), /permission denied/);
    }
  });
});

describe("who may change the list", () => {
  it("only the platform owner, with a fresh authenticator code", async () => {
    await refuses(() => save(null, "Cracked case", true, 60, { user: U.cust }), /Not authorised/);
    await refuses(() => save(null, "Cracked case", true, 60, { user: U.service }), /Not authorised/);
    await refuses(() => save(null, "Cracked case", true, 60, { fresh: false }), /authenticator code again/);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.platform_fault_categories()`)), /permission denied/);
    await refuses(() => as(U.cust, (q) => q(`select public.platform_fault_categories()`)), /Not authorised/);
  });
});

describe("creating and changing", () => {
  it("creates a category with a key made from its name; a clashing name gets a new key", async () => {
    expect(await save(null, "Cracked case", true, 60)).toBe("cracked_case");
    expect(await save(null, "Cracked case!", true, 61)).toBe("cracked_case_2");
    expect((await staffList()).map((c) => c.label)).toContain("Cracked case");
  });
  it("changing the name or position keeps the key; switching off hides it from staff but keeps it", async () => {
    await save("cracked_case", "Cracked or chipped case", true, 25);
    const list = await staffList();
    expect(list.map((c) => c.key).indexOf("cracked_case")).toBe(2);   // position 25 sits between Damaged (20) and Battery (30)
    await save("cracked_case", "Cracked or chipped case", false, 25);
    expect((await staffList()).map((c) => c.key)).not.toContain("cracked_case");
    const kept = (await as(U.owner, (q) => q(`select public.platform_fault_categories() as r`)))[0]!.r as { key: string; active: boolean }[];
    expect(kept.find((c) => c.key === "cracked_case")!.active).toBe(false);
  });
  it.each([
    ["too short", "x", /name \(2 to 40/],
    ["a link", "See https://evil.example", /cannot contain links/],
    ["an address", "mail me@evil.example", /cannot contain links/],
    ["only symbols", "!!!", /letters or numbers/],
  ])("refuses a name that is %s", async (_n, label, re) => { await refuses(() => save(null, label), re); });
  it("refuses a bad position, an unknown key and a missing on/off", async () => {
    await refuses(() => save(null, "Fine name", true, 0), /position/);
    await refuses(() => save(null, "Fine name", true, 1000), /position/);
    await refuses(() => save("nope", "Fine name", true, 10), /Unknown category/);
    await refuses(() => as(U.owner, (q) => q(`select public.platform_fault_category_save('damaged', 'Damaged', null, 20, 'Tidying the list')`)), /on or off/);
  });
  it("at most 12 can be active at a time", async () => {
    const active = (await staffList()).length;
    for (let i = active; i < 12; i++) await save(null, `Extra ${i}`, true, 200 + i);
    expect((await staffList()).length).toBe(12);
    await refuses(() => save(null, "One too many"), /At most 12/);
    await save(null, "Starts off", false, 300);                         // an inactive one is fine
    await refuses(() => save("cracked_case", "Cracked or chipped case", true, 25), /At most 12/);   // switching one on is the same limit
    await save("extra_" + active, `Extra ${active}`, false, 200 + active);
    await save("cracked_case", "Cracked or chipped case", true, 25);    // room again
    expect((await staffList()).length).toBe(12);
  });
});

describe("history", () => {
  it("every change is in the append-only history and the owner audit log", async () => {
    const ev = (await db.query<Row>(`select action from public.fault_category_events where category_key = 'cracked_case' order by id`)).rows.map((r) => r.action);
    expect(ev.slice(0, 3)).toEqual(["created", "changed", "changed"]);
    await refuses(() => db.query(`update public.fault_category_events set action = 'created'`), /append-only/);
    await refuses(() => db.query(`delete from public.fault_category_events`), /append-only/);
    const audit = (await db.query<Row>(`select count(*)::int as n from public.platform_audit_log where action like 'fault_category_%'`)).rows[0]!.n as number;
    expect(audit).toBeGreaterThan(5);
  });
});
