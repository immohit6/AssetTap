import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;
const U = {
  admin: "dddddddd-0000-4000-8000-0000000000b1",
  fm: "dddddddd-0000-4000-8000-0000000000b2",      // facility manager granted this facility
  fmNone: "dddddddd-0000-4000-8000-0000000000b3",  // facility manager with no grant
  viewer: "dddddddd-0000-4000-8000-0000000000b4",
};
beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a;
  for (const [k, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  const role = (u: string, r: string) => db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, $3)`, [u, a.orgId, r]);
  await role(U.admin, "org_admin"); await role(U.fm, "facility_manager"); await role(U.fmNone, "facility_manager"); await role(U.viewer, "viewer");
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [U.fm, a.orgId, a.facilityId]);
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.notification_outbox; delete from public.notification_prefs`);
  await db.exec(`update public.custody set returned_at = now() where returned_at is null; update public.assets set status = 'available'`);
  await db.exec(`update public.facilities set alerts_enabled = false, grace_minutes = 10, escalate_after_minutes = 120`);
});

const phone = () => a.assets[0]!;
const settings = (enabled: boolean, minutes = 120, org: Org = a, as = a.userId) =>
  withRole(db, "authenticated", as, (tx) => tx.query(`select public.set_alert_settings($1, $2, $3)`, [org.facilityId, enabled, minutes]));
const svc = <T,>(fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const sweep = async (iso: string) => (await svc((q) => q(`select public.sweep_alerts($1::timestamptz) as r`, [iso])))[0]!.r as { overdue: number; escalated: number; faults: number };
const rows = async (kind?: string) => (await db.query<{ kind: string; recipient_email: string; payload: Record<string, unknown>; dedupe_key: string }>(
  `select kind, recipient_email, payload, dedupe_key from public.notification_outbox ${kind ? `where kind = '${kind}'` : ""} order by recipient_email`)).rows;
const emails = async (kind: string) => (await rows(kind)).map((r) => r.recipient_email).sort();
const DUE = "2026-12-01T10:00:00Z";
async function overdueItem() {
  await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() });
  await db.query(`update public.custody set checked_out_at = $2::timestamptz - interval '8 hours', due_at = $2::timestamptz where asset_id = $1 and returned_at is null`, [phone().id, DUE]);
}

describe("alerts are off until a manager turns them on", () => {
  it("nothing is queued for an overdue item while alerts are off, which is the default", async () => {
    await overdueItem();
    expect(await sweep("2026-12-02T10:00:00Z")).toEqual({ overdue: 0, escalated: 0, faults: 0, maintenance: 0, guest_access_ended: 0 });
    expect((await rows()).length).toBe(0);
  });
  it("turning them on and off is permissioned, validated and audited", async () => {
    await settings(true, 90);
    expect((await db.query<{ alerts_enabled: boolean; escalate_after_minutes: number }>(`select alerts_enabled, escalate_after_minutes from public.facilities where id = $1`, [a.facilityId])).rows[0]).toEqual({ alerts_enabled: true, escalate_after_minutes: 90 });
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'alert_settings_changed' order by created_at desc limit 1`);
    expect(log.rows[0]!.detail).toBe("on, escalate after 90 min");
    await expect(settings(true, 4)).rejects.toThrow(/between 5 minutes and 7 days/);
    await expect(settings(true, 10081)).rejects.toThrow(/between 5 minutes and 7 days/);
    await expect(settings(true, 60, a, f.b.userId)).rejects.toThrow(/Not authorised/);
    await expect(settings(true, 60, f.b, a.userId)).rejects.toThrow(/Not authorised/);
    await expect(settings(true, 60, a, U.viewer)).rejects.toThrow(/Not authorised/);
    await settings(true, 60, a, U.fm);
  });
});

describe("overdue alerts", () => {
  beforeEach(async () => { await settings(true, 120); await overdueItem(); });

  it("nothing before the due time plus grace; then managers hear once", async () => {
    expect(await sweep("2026-12-01T10:10:00Z")).toMatchObject({ overdue: 0 });       // exactly due + 10 min grace: not yet
    expect(await sweep("2026-12-01T10:10:01Z")).toMatchObject({ overdue: 3 });
    expect(await emails("overdue_manager")).toEqual(["A@example.test", "admin@example.test", "fm@example.test"].sort());
    expect(await emails("overdue_manager")).not.toContain("viewer@example.test");      // viewers get no alerts
    expect(await emails("overdue_manager")).not.toContain("fmNone@example.test");      // a facility manager without a grant does not hear about it
    expect(await emails("overdue_manager")).not.toContain("B@example.test");           // nor does another organisation
  });

  it("running the sweep again, even many times, never queues a duplicate", async () => {
    await sweep("2026-12-01T10:11:00Z");
    for (const t of ["2026-12-01T10:11:00Z", "2026-12-01T10:30:00Z", "2026-12-01T11:00:00Z"]) expect(await sweep(t)).toEqual({ overdue: 0, escalated: 0, faults: 0, maintenance: 0, guest_access_ended: 0 });
    expect((await rows("overdue_manager")).length).toBe(3);
  });

  it("escalates to owners only, once, after the escalation time", async () => {
    await sweep("2026-12-01T10:11:00Z");
    expect(await sweep("2026-12-01T12:09:00Z")).toMatchObject({ escalated: 0 });        // due + grace + 120 min = 12:10
    expect(await sweep("2026-12-01T12:10:01Z")).toMatchObject({ escalated: 1 });
    expect(await emails("overdue_owner")).toEqual(["A@example.test"]);
    expect(await sweep("2026-12-02T09:00:00Z")).toEqual({ overdue: 0, escalated: 0, faults: 0, maintenance: 0, guest_access_ended: 0 });
  });

  it("the message holds the facts managers need and nothing about people", async () => {
    await sweep("2026-12-01T11:00:00Z");
    const p = (await rows("overdue_manager"))[0]!.payload;
    expect(p).toMatchObject({ asset_name: "Phone A", facility_name: "Facility A", minutes_overdue: 60 });
    expect(JSON.stringify(p)).not.toContain(a.staff[0]!.name);
  });

  it("an item returned in time is never alerted, and an item returned later stops further escalation", async () => {
    await act(db, { action: "return", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() });
    expect(await sweep("2026-12-01T12:00:00Z")).toEqual({ overdue: 0, escalated: 0, faults: 0, maintenance: 0, guest_access_ended: 0 });
  });

  it("a person can switch off overdue mail and then does not receive it, while others still do", async () => {
    await withRole(db, "authenticated", U.admin, (tx) => tx.query(`select public.set_notification_pref('overdue', false)`));
    await sweep("2026-12-01T11:00:00Z");
    expect(await emails("overdue_manager")).toEqual(["A@example.test", "fm@example.test"].sort());
  });

  it("only that facility's alert setting matters, and two facilities do not mix", async () => {
    await db.query(`update public.facilities set alerts_enabled = false where id = $1`, [a.facilityId]);
    await settings(true, 60, f.b, f.b.userId);
    await act(db, { action: "collect", pin: f.b.staff[0]!.pin, facilityId: f.b.facilityId, qr: f.b.assets[0]!.qr, key: newKey() });
    await db.query(`update public.custody set due_at = $2::timestamptz where asset_id = $1 and returned_at is null`, [f.b.assets[0]!.id, DUE]);
    await sweep("2026-12-01T12:00:00Z");
    expect(await emails("overdue_manager")).toEqual(["B@example.test"]);
  });
});

describe("fault alerts", () => {
  beforeEach(async () => { await settings(true, 120); });
  it("a fault reported in the last 24 hours alerts managers once; older ones do not; the note is never sent", async () => {
    await act(db, { action: "collect", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: phone().qr, key: newKey() });
    await act(db, { action: "report_fault", pin: a.staff[0]!.pin, facilityId: a.facilityId, qr: phone().qr, key: newKey(), note: "Resident room 12 screen cracked" });
    const now = (await db.query<{ t: Date }>(`select clock_timestamp() + interval '1 minute' as t`)).rows[0]!.t.toISOString();
    expect(await sweep(now)).toMatchObject({ faults: 3 });
    expect(await sweep(now)).toMatchObject({ faults: 0 });
    expect(JSON.stringify(await rows("fault"))).not.toContain("Resident");
    await db.exec(`delete from public.notification_outbox`);
    expect(await sweep(new Date(Date.parse(now) + 25 * 3_600_000).toISOString())).toMatchObject({ faults: 0 });
  });
});

describe("preferences", () => {
  it("only your own, only known kinds, and nobody else can read or change them", async () => {
    await expect(withRole(db, "authenticated", U.admin, (tx) => tx.query(`select public.set_notification_pref('marketing', true)`))).rejects.toThrow(/Unknown kind/);
    await withRole(db, "authenticated", U.admin, (tx) => tx.query(`select public.set_notification_pref('fault', false)`));
    const mine = await withRole(db, "authenticated", U.admin, async (tx) => (await tx.query<{ n: number }>(`select count(*)::int n from public.notification_prefs`)).rows[0]!.n);
    const theirs = await withRole(db, "authenticated", U.viewer, async (tx) => (await tx.query<{ n: number }>(`select count(*)::int n from public.notification_prefs`)).rows[0]!.n);
    expect([mine, theirs]).toEqual([1, 0]);
    await expect(withRole(db, "authenticated", U.admin, (tx) => tx.query(`update public.notification_prefs set enabled = true`))).rejects.toThrow(/permission denied/i);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.set_notification_pref('fault', true)`))).rejects.toThrow(/permission denied/i);
  });
});

describe("the outbox: claiming, retrying and giving up", () => {
  const queue = async (n = 1) => {
    await db.query(`insert into public.notification_outbox (org_id, facility_id, kind, dedupe_key, recipient_user_id, recipient_email, payload, next_attempt_at)
                    select $1, $2, 'fault', 'test:' || g || ':' || random()::text, $3, 'A@example.test', '{}'::jsonb, '2026-11-30T00:00:00Z' from generate_series(1, $4) g`, [a.orgId, a.facilityId, a.userId, n]);
  };
  const claim = async (iso: string, limit = 20) => (await svc((q) => q(`select * from public.claim_notifications($1, $2::timestamptz)`, [limit, iso]))) as { id: string; attempts: number; status: string }[];
  const done = (id: string, ok: boolean, iso: string, err?: string) => svc((q) => q(`select public.complete_notification($1, $2, $3, $4::timestamptz)`, [id, ok, err ?? null, iso]));
  const one = async (id: string) => (await db.query<{ status: string; attempts: number; next_attempt_at: Date; last_error: string | null; sent_at: Date | null }>(`select status, attempts, next_attempt_at, last_error, sent_at from public.notification_outbox where id = $1`, [id])).rows[0]!;
  const T0 = "2026-12-01T00:00:00Z";

  it("claims due rows once, honours the limit, and leases them", async () => {
    await queue(5);
    const first = await claim(T0, 3);
    expect(first).toHaveLength(3);
    expect(first.every((r) => r.status === "sending" && r.attempts === 1)).toBe(true);
    expect(await claim(T0, 10)).toHaveLength(2);                 // the other two; never the first three again
    expect(await claim(T0, 10)).toHaveLength(0);
    expect(await claim("2026-12-01T00:14:59Z", 10)).toHaveLength(0);
    const again = await claim("2026-12-01T00:15:01Z", 10);       // a worker that died: the lease ran out
    expect(again).toHaveLength(5);
    expect(again.every((r) => r.attempts === 2)).toBe(true);
  });

  it("a successful send is final", async () => {
    await queue();
    const [r] = await claim(T0);
    await done(r!.id, true, "2026-12-01T00:01:00Z");
    expect(await one(r!.id)).toMatchObject({ status: "sent", last_error: null });
    expect(await claim("2027-01-01T00:00:00Z")).toHaveLength(0);
    await done(r!.id, false, "2026-12-01T00:02:00Z", "late");     // a stray late report changes nothing
    expect((await one(r!.id)).status).toBe("sent");
  });

  it("failures retry with growing delays (1, 5, 15, 60, 240 minutes) and the sixth failure is final", async () => {
    await queue();
    let now = Date.parse(T0);
    const delays = [1, 5, 15, 60, 240];
    let id = "";
    for (let attempt = 1; attempt <= 5; attempt++) {
      const [r] = await claim(new Date(now).toISOString());
      expect(r, `attempt ${attempt}`).toBeDefined();
      id = r!.id;
      expect(r!.attempts).toBe(attempt);
      await done(id, false, new Date(now).toISOString(), "provider said no");
      const row = await one(id);
      expect(row.status).toBe("pending");
      expect(row.next_attempt_at.getTime() - now).toBe(delays[attempt - 1]! * 60_000);
      expect(await claim(new Date(now + delays[attempt - 1]! * 60_000 - 1000).toISOString())).toHaveLength(0);   // not before it is due
      now += delays[attempt - 1]! * 60_000;
    }
    const [last] = await claim(new Date(now).toISOString());
    expect(last!.attempts).toBe(6);
    await done(id, false, new Date(now).toISOString(), "x".repeat(500));
    const dead = await one(id);
    expect(dead.status).toBe("dead");
    expect(dead.last_error!.length).toBe(300);
    expect(await claim("2030-01-01T00:00:00Z")).toHaveLength(0);
  });

  it("only the server's service role can use it; managers, anon and the app cannot read the queue", async () => {
    await queue();
    for (const sig of ["public.sweep_alerts(timestamptz)", "public.claim_notifications(integer,timestamptz)", "public.complete_notification(uuid,boolean,text,timestamptz)"]) {
      for (const [role, ok] of [["anon", false], ["authenticated", false], ["service_role", true]] as const) {
        const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, sig]);
        expect(r.rows[0]!.ok, `${role} ${sig}`).toBe(ok);
      }
    }
    for (const role of ["authenticated", "service_role", "anon"] as const) {
      await expect(withRole(db, role, role === "authenticated" ? a.userId : null, (tx) => tx.query(`select * from public.notification_outbox`)), role).rejects.toThrow(/permission denied/i);
    }
  });
});
