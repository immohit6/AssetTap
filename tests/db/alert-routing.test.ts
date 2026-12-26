/**
 * Manager alert routing (migration 20270119000400): choose which managers get which kind of alert at a facility.
 * Two unrelated organisations, two facilities in one of them, and every manager role. Real migrations on PGlite.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite; let f: Fixtures; let a: Org; let b: Org; let fac2: string;
type Row = Record<string, unknown>;
const OA = "eeeeeeee-0000-4000-8000-0000000000a1";    // org admin of A
const FM1 = "eeeeeeee-0000-4000-8000-0000000000f1";   // facility manager, granted facility 1 of A
const FM2 = "eeeeeeee-0000-4000-8000-0000000000f2";   // facility manager, granted facility 2 of A only
const EMAIL: Record<string, string> = {};
const as = <T,>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const route = (user: string, facility: string, kind: string, users: string[]) => as(user, async (q) => (await q(`select public.set_alert_route($1, $2, $3::uuid[]) as n`, [facility, kind, users]))[0]!.n as number);
const read = (user: string, facility: string) => as(user, async (q) => (await q(`select public.facility_alert_routing($1) as r`, [facility]))[0]!.r as { managers: { user_id: string; email: string; role: string }[]; routes: Record<string, string[]> });
const who = async (facility: string, kind: string, owners = false, mandatory = false, org = a.orgId) =>
  (await db.query<Row>(`select rcpt_email from public._alert_recipients($1, $2, $3, $4, $5)`, [org, facility, kind, owners, mandatory])).rows.map((r) => r.rcpt_email as string).sort();
const outbox = async (kind: string) => (await db.query<Row>(`select recipient_email from public.notification_outbox where kind = $1`, [kind])).rows.map((r) => r.recipient_email as string).sort();
const phone = () => a.assets[0]!;
const ALL_F1 = () => ["fm1@example.test", "oa@example.test", "owner-a@example.test"];
const KINDS = ["overdue", "fault", "maintenance", "handover", "task", "missing", "quarantine", "warranty"];

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.org_billing set plan_key = 'pilot', status = 'active', interval = null, trial_ends_at = null, pilot_approved_at = now()`);
  await db.query(`update public.facility_entitlements set plan_key = 'pilot'`);
  await db.query(`update public.facilities set alerts_enabled = true`);
  fac2 = ((await db.query<{ id: string }>(`insert into public.facilities (org_id, name, alerts_enabled) values ($1, 'Second ward', true) returning id`, [a.orgId])).rows[0]!).id;
  for (const [id, email] of [[a.userId, "owner-a@example.test"], [b.userId, "owner-b@example.test"], [OA, "oa@example.test"], [FM1, "fm1@example.test"], [FM2, "fm2@example.test"]] as const) {
    await db.query(`insert into auth.users (id, email) values ($1, $2) on conflict (id) do update set email = excluded.email`, [id, email]); EMAIL[id] = email;
  }
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'org_admin'), ($3, $2, 'facility_manager'), ($4, $2, 'facility_manager')`, [OA, a.orgId, FM1, FM2]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3), ($4, $2, $5)`, [FM1, a.orgId, a.facilityId, FM2, fac2]);
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.alert_routes; delete from public.notification_prefs; delete from public.notification_outbox;
    alter table public.asset_holds disable trigger asset_holds_guard; alter table public.asset_holds disable trigger asset_holds_no_truncate;
    delete from public.asset_holds;
    alter table public.asset_holds enable trigger asset_holds_guard; alter table public.asset_holds enable trigger asset_holds_no_truncate;
    update public.assets set status = 'available';`);
  // every test starts from the same people and access, whatever the one before did
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'facility_manager') on conflict do nothing`, [FM1, a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3) on conflict do nothing`, [FM1, a.orgId, a.facilityId]);
});

describe("with no routes nothing changes", () => {
  it("every kind goes to the same people as before: owners, org admins and the facility's own managers", async () => {
    for (const k of KINDS) expect(await who(a.facilityId, k), k).toEqual(ALL_F1());
    expect(await who(fac2, "fault")).toEqual(["fm2@example.test", "oa@example.test", "owner-a@example.test"]);
    expect(await who(b.facilityId, "fault", false, false, b.orgId)).toEqual(["owner-b@example.test"]);
  });
});

describe("choosing who gets a kind of alert", () => {
  it("only the chosen manager gets that kind, and other kinds are untouched", async () => {
    expect(await route(a.userId, a.facilityId, "fault", [FM1])).toBe(1);
    expect(await who(a.facilityId, "fault")).toEqual(["fm1@example.test"]);
    expect(await who(a.facilityId, "overdue")).toEqual(ALL_F1());
    expect(await route(a.userId, a.facilityId, "overdue", [FM1, OA])).toBe(2);
    expect(await who(a.facilityId, "overdue")).toEqual(["fm1@example.test", "oa@example.test"]);
  });
  it("is per facility: routing one ward does not change another, and never reaches another organisation", async () => {
    await route(a.userId, a.facilityId, "fault", [FM1]);
    expect(await who(fac2, "fault")).toEqual(["fm2@example.test", "oa@example.test", "owner-a@example.test"]);
    expect(await who(b.facilityId, "fault", false, false, b.orgId)).toEqual(["owner-b@example.test"]);
  });
  it("clearing the choice returns to everyone, and choosing again replaces rather than adds", async () => {
    await route(a.userId, a.facilityId, "task", [FM1]);
    await route(a.userId, a.facilityId, "task", [OA]);
    expect(await who(a.facilityId, "task")).toEqual(["oa@example.test"]);
    expect(await route(a.userId, a.facilityId, "task", [])).toBe(0);
    expect(await who(a.facilityId, "task")).toEqual(ALL_F1());
  });
  it("repeating a save is harmless, and a person listed twice counts once", async () => {
    expect(await route(a.userId, a.facilityId, "handover", [FM1, FM1, FM1])).toBe(1);
    expect(await route(a.userId, a.facilityId, "handover", [FM1])).toBe(1);
    expect((await db.query<Row>(`select count(*)::int n from public.alert_routes`)).rows[0]!.n).toBe(1);
  });
  it("every kind of alert can be routed", async () => {
    for (const k of KINDS) { await route(a.userId, a.facilityId, k, [OA]); expect(await who(a.facilityId, k), k).toEqual(["oa@example.test"]); }
  });
});

describe("an alert is never lost", () => {
  it("a chosen person's own opt-out is respected, and if every chosen person opted out it goes to everyone as before", async () => {
    await route(a.userId, a.facilityId, "fault", [FM1, OA]);
    await as(FM1, (q) => q(`select public.set_notification_pref('fault', false)`));
    expect(await who(a.facilityId, "fault")).toEqual(["oa@example.test"]);
    await as(OA, (q) => q(`select public.set_notification_pref('fault', false)`));
    expect(await who(a.facilityId, "fault")).toEqual(["owner-a@example.test"]);   // everyone eligible who has not opted out: the owner
  });
  it("if the chosen manager loses access to the facility or leaves, the alert falls back to everyone", async () => {
    await route(a.userId, a.facilityId, "maintenance", [FM1]);
    await db.query(`delete from public.facility_grants where user_id = $1 and facility_id = $2`, [FM1, a.facilityId]);
    expect(await who(a.facilityId, "maintenance")).toEqual(["oa@example.test", "owner-a@example.test"]);
    await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [FM1, a.orgId, a.facilityId]);
    expect(await who(a.facilityId, "maintenance")).toEqual(["fm1@example.test"]);   // access back: the choice applies again
    await db.query(`delete from public.memberships where user_id = $1 and org_id = $2`, [FM1, a.orgId]);
    expect(await who(a.facilityId, "maintenance")).toEqual(["oa@example.test", "owner-a@example.test"]);
  });
  it("owner escalations and mandatory safety alerts ignore routes and reach everyone eligible", async () => {
    await route(a.userId, a.facilityId, "overdue", [FM1]);
    expect(await who(a.facilityId, "overdue", true)).toEqual(["owner-a@example.test"]);
    await route(a.userId, a.facilityId, "quarantine", [FM1]);
    expect(await who(a.facilityId, "quarantine", false, true)).toEqual(ALL_F1());
  });
  it("end to end through a real alert: a major quarantine follows the choice, a safety quarantine still reaches everyone", async () => {
    await route(a.userId, a.facilityId, "quarantine", [FM1]);
    await as(a.userId, (q) => q(`select public.place_asset_hold($1, 'major', 'Cracked screen', false)`, [phone().id]));
    expect(await outbox("asset_quarantined")).toEqual(["fm1@example.test"]);
    await db.exec(`delete from public.notification_outbox; alter table public.asset_holds disable trigger asset_holds_guard; alter table public.asset_holds disable trigger asset_holds_no_truncate; delete from public.asset_holds; alter table public.asset_holds enable trigger asset_holds_guard; alter table public.asset_holds enable trigger asset_holds_no_truncate; update public.assets set status = 'available';`);
    await as(a.userId, (q) => q(`select public.place_asset_hold($1, 'safety', 'Battery swelling', false)`, [phone().id]));
    expect(await outbox("asset_quarantined")).toEqual(ALL_F1());
  });
});

describe("who may choose, and who may be chosen", () => {
  it("the owner, an org admin and the facility's own manager can choose for that facility", async () => {
    await route(a.userId, a.facilityId, "fault", [OA]);
    await route(OA, a.facilityId, "fault", [FM1]);
    await route(FM1, a.facilityId, "fault", [a.userId]);
    expect(await who(a.facilityId, "fault")).toEqual(["owner-a@example.test"]);
  });
  it("a manager of another facility, another organisation, a visitor or the server cannot", async () => {
    for (const [who_, run] of [
      ["manager of the other ward", () => route(FM2, a.facilityId, "fault", [FM1])],
      ["organisation B owner", () => route(b.userId, a.facilityId, "fault", [FM1])],
      ["anon", () => withRole(db, "anon", null, (tx) => tx.query(`select public.set_alert_route($1, 'fault', array[]::uuid[])`, [a.facilityId]))],
      ["server", () => withRole(db, "service_role", null, (tx) => tx.query(`select public.set_alert_route($1, 'fault', array[]::uuid[])`, [a.facilityId]))],
    ] as const) await expect(run(), who_).rejects.toThrow(/Not authorised|permission denied/);
    await expect(route(a.userId, "99999999-0000-4000-8000-000000000000", "fault", [])).rejects.toThrow(/Not authorised/);
    expect((await db.query<Row>(`select count(*)::int n from public.alert_routes`)).rows[0]!.n).toBe(0);
  });
  it("only people who manage THIS facility can be chosen", async () => {
    await expect(route(a.userId, a.facilityId, "fault", [b.userId])).rejects.toThrow(/Choose people who manage this facility/);    // another organisation
    await expect(route(a.userId, a.facilityId, "fault", [FM2])).rejects.toThrow(/Choose people who manage this facility/);          // a manager of the other ward
    await expect(route(a.userId, a.facilityId, "fault", [FM1, FM2])).rejects.toThrow(/Choose people who manage this facility/);     // one good, one not: nothing is saved
    await expect(route(a.userId, a.facilityId, "fault", ["99999999-0000-4000-8000-000000000000"])).rejects.toThrow(/Choose people/);
    expect((await db.query<Row>(`select count(*)::int n from public.alert_routes`)).rows[0]!.n).toBe(0);
    await route(a.userId, fac2, "fault", [FM2]);   // but FM2 can be chosen for their own ward
    expect(await who(fac2, "fault")).toEqual(["fm2@example.test"]);
  });
  it("refuses an unknown kind, a missing list and an oversized list", async () => {
    await expect(route(a.userId, a.facilityId, "everything", [FM1])).rejects.toThrow(/Unknown kind/);
    await expect(as(a.userId, (q) => q(`select public.set_alert_route($1, 'fault', null)`, [a.facilityId]))).rejects.toThrow(/Choose who should get/);
    await expect(route(a.userId, a.facilityId, "fault", Array.from({ length: 26 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`))).rejects.toThrow(/up to 25/);
  });
});

describe("reading the current choices", () => {
  it("lists only this facility's managers, with the current choices", async () => {
    await route(a.userId, a.facilityId, "fault", [FM1]);
    const r = await read(OA, a.facilityId);
    expect(r.managers.map((m) => m.email)).toEqual(ALL_F1());
    expect(r.managers.map((m) => m.email)).not.toContain("fm2@example.test");
    expect(r.managers.map((m) => m.email)).not.toContain("owner-b@example.test");
    expect(r.routes).toEqual({ fault: [FM1] });
  });
  it("hides a chosen person who is no longer a manager of the facility", async () => {
    await route(a.userId, a.facilityId, "fault", [FM1, OA]);
    await db.query(`delete from public.facility_grants where user_id = $1 and facility_id = $2`, [FM1, a.facilityId]);
    expect((await read(a.userId, a.facilityId)).routes).toEqual({ fault: [OA] });
    await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [FM1, a.orgId, a.facilityId]);
  });
  it("cannot be read by another organisation, another ward's manager, a visitor or the server", async () => {
    for (const run of [() => read(b.userId, a.facilityId), () => read(FM2, a.facilityId),
      () => withRole(db, "anon", null, (tx) => tx.query(`select public.facility_alert_routing($1)`, [a.facilityId])),
      () => withRole(db, "service_role", null, (tx) => tx.query(`select public.facility_alert_routing($1)`, [a.facilityId]))])
      await expect(run()).rejects.toThrow(/Not authorised|permission denied/);
  });
});

describe("history and tidiness", () => {
  it("each change is audited with a count and a kind, never an address", async () => {
    const since = String((await db.query<Row>(`select clock_timestamp()::text t`)).rows[0]!.t);   // the history is permanent, so look only at this test's rows
    await route(a.userId, a.facilityId, "fault", [FM1, OA]);
    await route(a.userId, a.facilityId, "fault", []);
    const rows = (await db.query<Row>(`select detail from public.audit_log where action = 'alert_route_changed' and created_at >= $1::timestamptz order by created_at, id`, [since])).rows.map((r) => String(r.detail));
    expect(rows).toEqual(["fault: 2 chosen", "fault: everyone who manages the facility"]);
    expect(rows.join(" ")).not.toMatch(/@/);
  });
  it("the table is closed to every role, and a deleted person's choices go with them", async () => {
    for (const [role, user] of [["anon", null], ["authenticated", a.userId], ["service_role", null]] as const)
      await expect(withRole(db, role, user, (tx) => tx.query(`select * from public.alert_routes`)), role).rejects.toThrow(/permission denied/);
    await route(a.userId, a.facilityId, "fault", [FM1]);
    await db.query(`delete from public.notification_prefs where user_id = $1`, [FM1]);
    await db.query(`delete from public.facility_grants where user_id = $1`, [FM1]);
    await db.query(`delete from public.memberships where user_id = $1`, [FM1]);
    await db.query(`delete from auth.users where id = $1`, [FM1]);
    expect((await db.query<Row>(`select count(*)::int n from public.alert_routes`)).rows[0]!.n).toBe(0);
  });
});
