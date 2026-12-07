/**
 * Stage 3 part 2a (migration 20270103000200): editable wording for alert e-mails. Placeholder and link rules, owner-only with a fresh
 * authenticator code, reset, the append-only history, and the server-only read used by the e-mail worker.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createDb, withRole } from "./helpers";

let db: PGlite;
type Row = Record<string, unknown>;
type Q = (sql: string, p?: unknown[]) => Promise<Row[]>;
const U = { owner: "eeeeeeee-0000-4000-8000-0000000000e1", service: "eeeeeeee-0000-4000-8000-0000000000e2", cust: "eeeeeeee-0000-4000-8000-0000000000e3" };
const as = <T,>(user: string, fn: (q: Q) => Promise<T>, opts: { fresh?: boolean } = {}) =>
  withRole(db, "authenticated", user, async (tx) => {
    const amr = opts.fresh === false ? [] : [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, aal: "aal2", amr })]);
    return fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]);
  });
const refuses = async (fn: () => Promise<unknown>, re: RegExp) => { await expect(fn()).rejects.toThrow(re); };
const save = (kind: string, subject: string, intro: string, opts: { fresh?: boolean; user?: string } = {}) =>
  as(opts.user ?? U.owner, (q) => q(`select public.platform_notification_template_save($1, $2, $3, 'Clearer wording for staff')`, [kind, subject, intro]), opts);
const textError = async (s: string, i: string) => (await db.query<Row>(`select public._notification_text_error($1, $2) as e`, [s, i])).rows[0]!.e as string | null;

beforeAll(async () => {
  db = await createDb();
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner'), ($2, 'service_admin')`, [U.owner, U.service]);
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'verified')`, [U.owner, U.service]);
});
afterAll(async () => { await db.close(); });

describe("the wording rules", () => {
  it("accepts the four placeholders", async () => {
    expect(await textError("Overdue: {asset}", "{asset} at {facility} was due at {when} and is now {duration} overdue.")).toBeNull();
  });
  it.each([
    ["short subject", "ab", "A long enough opening text.", /subject must be/],
    ["short intro", "Good subject", "short", /opening text must be/],
    ["multi-line subject", "Line one\nLine two", "A long enough opening text.", /one line/],
    ["a web link", "Good subject", "Please visit https://evil.example now.", /Web links/],
    ["a www link", "Good subject", "Go to www.evil.example today.", /Web links/],
    ["an e-mail address", "Good subject", "Write to boss@evil.example now.", /e-mail addresses/],
    ["an unknown placeholder", "Good {resident}", "A long enough opening text.", /not a placeholder/],
    ["a stray bracket", "Good subject", "A long enough opening text {", /Curly brackets/],
    ["a control character", "Good subject", "A long enough\u0007 opening text.", /not allowed/],
  ])("refuses %s", async (_n, s, i, re) => { expect(await textError(s, i)).toMatch(re); });
});

describe("who may change it", () => {
  it("only the platform owner, with a fresh authenticator code", async () => {
    await refuses(() => save("fault", "Fault on {asset}", "A fault was reported on {asset} at {facility}.", { user: U.cust }), /Not authorised/);
    await refuses(() => save("fault", "Fault on {asset}", "A fault was reported on {asset} at {facility}.", { user: U.service }), /Not authorised/);
    await refuses(() => save("fault", "Fault on {asset}", "A fault was reported on {asset} at {facility}.", { fresh: false }), /authenticator code again/);
    for (const role of ["anon"] as const) await refuses(() => withRole(db, role, null, (tx) => tx.query(`select public.platform_notification_templates()`)), /permission denied/);
    await refuses(() => withRole(db, "service_role", null, (tx) => tx.query(`select public.platform_notification_template_save('fault', 'abc', 'abcdefghijk', 'reason here')`)), /permission denied/);
  });
  it("direct table access is closed to every app role", async () => {
    for (const t of ["notification_template_overrides", "notification_template_events"]) {
      await refuses(() => as(U.owner, (q) => q(`select * from public.${t}`)), /permission denied/);
      await refuses(() => withRole(db, "service_role", null, (tx) => tx.query(`select * from public.${t}`)), /permission denied/);
    }
  });
  it("the server-only read is for the service role alone", async () => {
    await refuses(() => as(U.owner, (q) => q(`select public.notification_template_overrides()`)), /permission denied/);
    await refuses(() => withRole(db, "anon", null, (tx) => tx.query(`select public.notification_template_overrides()`)), /permission denied/);
    const r = await withRole(db, "service_role", null, async (tx) => ((await tx.query(`select public.notification_template_overrides() as r`)).rows[0] as { r: unknown }).r);
    expect(r).toEqual({});
  });
});

describe("saving, reading and resetting", () => {
  it("saves wording for one kind and the worker sees it; other kinds are untouched", async () => {
    await save("fault", "Fault on {asset}", "A fault was reported on {asset} at {facility} ({when}).");
    const r = await withRole(db, "service_role", null, async (tx) => ((await tx.query(`select public.notification_template_overrides() as r`)).rows[0] as { r: unknown }).r) as Record<string, { subject: string; intro: string }>;
    expect(Object.keys(r)).toEqual(["fault"]);
    expect(r.fault!.subject).toBe("Fault on {asset}");
    const shown = (await as(U.owner, (q) => q(`select public.platform_notification_templates() as r`)))[0]!.r as Record<string, unknown>;
    expect(Object.keys(shown)).toEqual(["fault"]);
  });
  it("saving again replaces it; an e-mail that cannot be changed is refused", async () => {
    await save("fault", "Fault: {asset}", "Please look at {asset} at {facility} soon.");
    expect((await db.query<Row>(`select subject from public.notification_template_overrides where kind = 'fault'`)).rows[0]!.subject).toBe("Fault: {asset}");
    await refuses(() => save("handover_reminder", "Subject here", "A long enough opening text."), /cannot be changed/);
    await refuses(() => save("guest_access_ended", "Subject here", "A long enough opening text."), /cannot be changed/);
  });
  it("a bad text is refused with a sentence and changes nothing", async () => {
    await refuses(() => save("overdue_manager", "Overdue {asset}", "Click https://evil.example to fix it."), /Web links/);
    expect((await db.query<Row>(`select count(*)::int as n from public.notification_template_overrides where kind = 'overdue_manager'`)).rows[0]!.n).toBe(0);
  });
  it("reset goes back to the built-in wording; resetting twice is refused", async () => {
    await as(U.owner, (q) => q(`select public.platform_notification_template_reset('fault', 'Back to the default wording')`));
    expect((await db.query<Row>(`select count(*)::int as n from public.notification_template_overrides`)).rows[0]!.n).toBe(0);
    await refuses(() => as(U.owner, (q) => q(`select public.platform_notification_template_reset('fault', 'Back to the default wording')`)), /already uses the built-in/);
  });
  it("every change is in the append-only history and the owner audit log", async () => {
    const ev = (await db.query<Row>(`select action from public.notification_template_events where kind = 'fault' order by id`)).rows.map((r) => r.action);
    expect(ev).toEqual(["saved", "saved", "reset"]);
    await refuses(() => db.query(`update public.notification_template_events set action = 'saved' where kind = 'fault'`), /append-only/);
    await refuses(() => db.query(`delete from public.notification_template_events`), /append-only/);
    const audit = (await db.query<Row>(`select action from public.platform_audit_log where action like 'notification_template_%' order by id`)).rows.map((r) => r.action);
    expect(audit).toEqual(["notification_template_saved", "notification_template_saved", "notification_template_reset"]);
  });
});
