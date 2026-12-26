/**
 * Pay first, details after (migration 20270119000600). A new customer gets a pending organisation straight away; after payment they
 * complete one page (organisation name, facility name, time zone). Two unrelated organisations; real migrations on PGlite.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures } from "./helpers";

let db: PGlite; let f: Fixtures;
type Row = Record<string, unknown>;
const NEW1 = "dddddddd-0000-4000-8000-000000000001";   // a brand-new customer
const NEW2 = "dddddddd-0000-4000-8000-000000000002";   // another brand-new customer, unrelated
const STAFF = "dddddddd-0000-4000-8000-0000000000a1";  // platform staff
const MEMBER = "dddddddd-0000-4000-8000-0000000000b1"; // a facility manager inside a pending organisation
const as = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query<Row>(sql, p)).rows));
const start = (user: string, plan = "starter", interval = "monthly") =>
  as(user, async (q) => (await q(`select public.create_pending_organisation($1, $2) as r`, [plan, interval]))[0]!.r as { org_id: string; facility_id: string });
const finish = (user: string, org: string, fac: string, tz: string) =>
  as(user, async (q) => (await q(`select public.complete_organisation_details($1, $2, $3) as r`, [org, fac, tz]))[0]!.r as { org_id: string; facility_id: string });
const state = (user: string) => as(user, async (q) => (await q(`select public.my_account_state() as s`))[0]!.s as Record<string, unknown>);
const name = async (org: string) => (await db.query<Row>(`select name, details_confirmed from public.organizations where id = $1`, [org])).rows[0]!;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db);
  for (const id of [NEW1, NEW2, STAFF, MEMBER]) await db.query(`insert into auth.users (id, email) values ($1, $2) on conflict (id) do nothing`, [id, `${id.slice(-2)}@example.test`]);
  await db.query(`insert into public.platform_admins (user_id, role) values ($1, 'owner') on conflict do nothing`, [STAFF]);
});
afterAll(async () => { await db.close(); });

describe("organisations that already exist", () => {
  it("count as done, so nobody already using AssetTap is sent to the details page", async () => {
    expect((await name(f.a.orgId)).details_confirmed).toBe(true);
    expect((await name(f.b.orgId)).details_confirmed).toBe(true);
    expect((await state(f.a.userId)).details_pending).toBe(false);
  });
});

describe("starting: choose a plan, go straight to payment", () => {
  it("creates a pending organisation with placeholder names, on the chosen plan", async () => {
    const r = await start(NEW1, "professional", "annual");
    const o = await name(r.org_id);
    expect(o.name).toBe("New organisation (awaiting payment)");
    expect(o.details_confirmed).toBe(false);
    const fac = (await db.query<Row>(`select name, timezone from public.facilities where id = $1`, [r.facility_id])).rows[0]!;
    expect(fac.name).toBe("Main facility");
    const bill = (await db.query<Row>(`select plan_key, interval from public.org_billing where org_id = $1`, [r.org_id])).rows[0]!;
    expect(bill.plan_key).toBe("professional");
    expect(bill.interval).toBe("annual");
  });
  it("the account state says the details are pending, and the account is not operational until payment", async () => {
    const s = await state(NEW1);
    expect(s.details_pending).toBe(true);
    expect(s.operational).toBe(false);
    expect(s.role).toBe("owner");
  });
  it("is refused for a second organisation, for platform staff, and for a signed-out caller", async () => {
    await expect(start(NEW1)).rejects.toThrow(/already belong/i);
    await expect(start(STAFF)).rejects.toThrow();
    await expect(db.query(`select public.create_pending_organisation('starter','monthly')`)).rejects.toThrow();
  });
  it("rejects a plan that does not exist", async () => {
    await expect(start(NEW2, "enterprise")).rejects.toThrow();
  });
});

describe("finishing: organisation name, facility name, time zone", () => {
  it("the owner confirms the real names once, and the dashboard gate opens", async () => {
    const s = await state(NEW1);
    const org = s.org_id as string;
    const r = await finish(NEW1, "Sunrise Aged Care", "North Wing", "Australia/Perth");
    expect(r.org_id).toBe(org);
    const o = await name(org);
    expect(o.name).toBe("Sunrise Aged Care"); expect(o.details_confirmed).toBe(true);
    const fac = (await db.query<Row>(`select name, timezone from public.facilities where id = $1`, [r.facility_id])).rows[0]!;
    expect(fac.name).toBe("North Wing"); expect(fac.timezone).toBe("Australia/Perth");
    expect((await state(NEW1)).details_pending).toBe(false);
    const a = (await db.query<Row>(`select action from public.audit_log where org_id = $1 and action = 'organisation_details_confirmed'`, [org])).rows;
    expect(a.length).toBe(1);
  });
  it("cannot be done twice (a confirmed organisation cannot be renamed this way)", async () => {
    await expect(finish(NEW1, "Renamed Again", "Other", "Australia/Sydney")).rejects.toThrow(/Not authorised/);
    expect((await name((await state(NEW1)).org_id as string)).name).toBe("Sunrise Aged Care");
  });
  it("validates every field: empty, too long, control characters and unknown time zones", async () => {
    const r = await start(NEW2);
    await expect(finish(NEW2, "  ", "Ward", "Australia/Sydney")).rejects.toThrow(/organisation a name/);
    await expect(finish(NEW2, "x".repeat(121), "Ward", "Australia/Sydney")).rejects.toThrow(/organisation a name/);
    await expect(finish(NEW2, "Org\u0007", "Ward", "Australia/Sydney")).rejects.toThrow(/organisation a name/);
    await expect(finish(NEW2, "Org", "", "Australia/Sydney")).rejects.toThrow(/facility a name/);
    await expect(finish(NEW2, "Org", "Ward", "Mars/Olympus")).rejects.toThrow(/Unknown time zone/);
    await expect(finish(NEW2, "Org", "Ward", null as unknown as string)).rejects.toThrow(/Unknown time zone/);
    expect((await name(r.org_id)).details_confirmed).toBe(false);
  });
  it("only the owner of their own pending organisation can finish it: another customer, a member and signed-out callers cannot", async () => {
    const pending = (await state(NEW2)).org_id as string;
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'facility_manager')`, [MEMBER, pending]);
    await expect(finish(MEMBER, "Hijack", "Ward", "Australia/Sydney")).rejects.toThrow(/Not authorised/);
    await expect(finish(f.a.userId, "Hijack", "Ward", "Australia/Sydney")).rejects.toThrow(/Not authorised/);   // an owner of another, already-confirmed organisation
    await expect(finish(STAFF, "Hijack", "Ward", "Australia/Sydney")).rejects.toThrow(/Not authorised/);
    await expect(db.query(`select public.complete_organisation_details('x','y','Australia/Sydney')`)).rejects.toThrow();
    const o = await name(pending);
    expect(o.name).toBe("New organisation (awaiting payment)"); expect(o.details_confirmed).toBe(false);
    await db.query(`delete from public.memberships where user_id = $1`, [MEMBER]);
  });
  it("never touches the other organisations", async () => {
    await finish(NEW2, "Harbour View", "Ward 2", "Australia/Adelaide");
    expect((await name(f.a.orgId)).name).not.toBe("Harbour View");
    expect((await name(f.b.orgId)).name).not.toBe("Harbour View");
    const n = (await db.query<Row>(`select count(*)::int c from public.organizations where name = 'Harbour View'`)).rows[0]!.c;
    expect(n).toBe(1);
  });
});

describe("permissions", () => {
  it("only signed-in users can run the two new functions; the browser's anonymous role and the server key cannot", async () => {
    const r = (await db.query<Row>(`select p.proname, (select string_agg(x.rolname, ',' order by x.rolname) from pg_roles x where x.rolname in ('anon','authenticated','service_role') and has_function_privilege(x.rolname, p.oid, 'execute')) as can
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('create_pending_organisation','complete_organisation_details') order by 1`)).rows;
    expect(r.map((x) => x.can)).toEqual(["authenticated", "authenticated"]);
  });
});
