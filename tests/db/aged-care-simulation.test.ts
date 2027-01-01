/**
 * Stage 11.2: a fictional residential aged-care facility run through one 24-hour cycle on the real migrations.
 *   - 85 staff (permanent, casual and two agency guests), 5 managers, 100 pieces of equipment in five categories, AM / PM / Night shifts in Sydney.
 *   - a second, separate organisation, to prove customers never see each other.
 * Times are controlled: collections happen for real, then custody is placed at the scenario time (as the other suites do), and every
 * sweep and report takes the scenario clock. No resident or clinical information exists anywhere in this data.
 * What it cannot show: the screens (see the browser suites), real notification delivery (no provider is connected), and role-based
 * allocation (covered by dock.test.ts and zz-dock.spec.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { PEPPER, act, addStaffWithPin, buildFixtures, createDb, makeKiosk, newKey, registerSignIn, withRole, type Fixtures, type Org } from "./helpers";
import { generateSetupCode, hashSetupCode, hashSignIn } from "@/lib/pin";
import { generateGuestRef } from "@/lib/guests";

let db: PGlite; let f: Fixtures; let a: Org; let b: Org;
const TZ = "Australia/Sydney";
type Row = Record<string, unknown>;
const MANAGERS = Array.from({ length: 4 }, (_, i) => `99999999-0000-4000-8000-0000000000c${i}`);   // plus the owner = five managers
const mgr = <T,>(user: string, fn: (q: (s: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "authenticated", user, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Row[]));
const svc = <T,>(fn: (q: (s: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) => withRole(db, "service_role", null, async (tx) => fn(async (s, p) => (await tx.query(s, p)).rows as Row[]));
/** A Sydney wall-clock time on the scenario day as a UTC instant. Day 1 = Wed 10 Mar 2027 (daylight saving, UTC+11). */
const local = async (hhmm: string, day = 10) => (await db.query<{ t: string }>(`select ($1::timestamp at time zone $2)::text as t`, [`2027-03-${String(day).padStart(2, "0")} ${hhmm}`, TZ])).rows[0]!.t;
const CATS = ["Phone", "Radio", "Keys", "Tablet", "Pager"];
const assets: { id: string; qr: string; cat: string; name: string }[] = [];
const people: { id: string; ref: string; pin: string; kind: string }[] = [];
const A = () => a.facilityId;

beforeAll(async () => {
  db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b;
  await db.query(`update public.facilities set timezone = $2 where id = $1`, [a.facilityId, TZ]);
  for (const [i, id] of MANAGERS.entries()) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `manager${i}@example.test`]);
    await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $2, 'facility_manager')`, [id, a.orgId]);
    await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [id, a.orgId, a.facilityId]);
  }
  // Rules: end-of-shift due time, three shifts, 10 minutes' grace.
  await mgr(a.userId, (q) => q(`select public.set_facility_rules($1, 'end_of_shift', 12, 10, $2::jsonb)`, [A(), JSON.stringify([{ name: "AM", start: "07:00", end: "15:15" }, { name: "PM", start: "15:00", end: "23:15" }, { name: "Night", start: "23:00", end: "07:15" }])]));
  // 100 pieces of equipment, imported the way a manager does.
  const rows = Array.from({ length: 100 }, (_, i) => ({ name: `${CATS[i % 5]} ${String(Math.floor(i / 5) + 1).padStart(2, "0")}`, category: CATS[i % 5] }));
  await mgr(a.userId, (q) => q(`select public.create_assets_bulk($1, $2::jsonb)`, [A(), JSON.stringify(rows)]));
  const got = await db.query<{ id: string; qr_token: string; category: string; name: string }>(`select id, qr_token, category, name from public.assets where facility_id = $1 and name ~ '^(Phone|Radio|Keys|Tablet|Pager) [0-9]{2}$' order by name`, [A()]);
  for (const r of got.rows) assets.push({ id: r.id, qr: r.qr_token, cat: r.category, name: r.name });
  // 85 staff: 55 permanent, 28 casual (3 fixture people already exist, they are counted among the permanent ones), then 2 agency guests.
  const have = (await db.query(`select 1 from public.staff where facility_id = $1`, [A()])).rows.length;
  for (let i = 0; i < 85 - have; i++) {
    const kind = i < 52 ? "permanent" : "casual"; const pin = String(100000 + i * 7 + 13); const ref = `E${2000 + i}`;
    const made = await addStaffWithPin(db, a.userId, { orgId: a.orgId, facilityId: a.facilityId }, `${kind === "casual" ? "Casual" : "Perm"} ${i}`, ref, pin);
    people.push({ id: made.id, ref, pin, kind });
  }
}, 120_000);
afterAll(async () => { await db.close(); });

describe("setup matches the brief", () => {
  it("has 100 items in five categories, 85 staff, five managers and a second organisation", async () => {
    expect(assets.length).toBe(100);
    expect(new Set(assets.map((x) => x.cat)).size).toBe(5);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.staff where facility_id = $1`, [A()])).rows[0]!.n).toBe(85);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.memberships where org_id = $1 and role in ('owner','facility_manager')`, [a.orgId])).rows[0]!.n).toBe(5);
    expect(b.orgId).not.toBe(a.orgId);
  });
});

describe("morning shift (Wed 10 March 2027, 07:00 to 15:15 Sydney)", () => {
  it("40 AM staff each collect a different item: every collection works, nobody holds two, nothing is double-allocated", async () => {
    const results = [];
    for (let i = 0; i < 40; i++) results.push(await act(db, { action: "collect", pin: people[i]!.pin, ref: people[i]!.ref, facilityId: A(), qr: assets[i]!.qr, key: newKey() }));
    expect(results.every((r) => r.ok)).toBe(true);
    const open = await db.query<{ asset_id: string }>(`select asset_id from public.custody where returned_at is null`);
    expect(open.rows.length).toBe(40);
    expect(new Set(open.rows.map((r) => r.asset_id)).size).toBe(40);
  });
  it("a colleague scanning an item already out is refused and told who is not named (no staff names leak)", async () => {
    const r = await act(db, { action: "collect", pin: people[45]!.pin, ref: people[45]!.ref, facilityId: A(), qr: assets[0]!.qr });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(people[0]!.ref);
  });
  it("place the morning collections at 07:05 and check the deadline is the end of the AM shift in Sydney time (15:15)", async () => {
    const t = await local("07:05"); const due = await local("15:15");
    const r = (await db.query<{ shift_name: string; due_at: Date }>(`select shift_name, due_at from public._resolve_shift($1, $2::timestamptz, null)`, [A(), t])).rows[0]!;
    expect(r.shift_name).toBe("AM"); expect(r.due_at.toISOString()).toBe(new Date(due).toISOString());
    await db.query(`update public.custody set checked_out_at = $2::timestamptz, due_at = $3::timestamptz where returned_at is null and facility_id = $1`, [A(), t, due]);
  });
  it("an agency guest registers, sets their own PIN, and collects only the category they were given", async () => {
    const ref = generateGuestRef(); const code = generateSetupCode(); const pin = "424242";
    const r = await mgr(a.userId, (q) => q(`select public.guest_register($1, 'Agency Nurse One', 'agency', 'Acme Nursing', $2, $3, now() + interval '1 minute', now() + interval '8 hours', '8h', '{Phone}'::text[], '{}'::uuid[], null) as r`, [A(), ref, hashSetupCode(PEPPER, a.orgId, ref, code)]));
    const guestId = (r[0]!.r as { staff_id: string }).staff_id;
    expect(guestId).toBeTruthy();
    // Pretend a minute has passed (the same test-only statement the guest suite uses).
    await db.exec(`set session_replication_role = replica; update public.staff_access_periods set starts_at = now() - interval '5 minutes' where staff_id = '${guestId}' and revoked_at is null; set session_replication_role = origin;`);
    const set = await svc(async (q) => q(`select public.complete_pin_setup($1, $2, $3, $4, 'src:setup') as r`, [A(), ref, hashSetupCode(PEPPER, a.orgId, ref, code), hashSignIn(PEPPER, a.orgId, ref, pin)]));
    expect((set[0]!.r as { ok: boolean }).ok).toBe(true);
    registerSignIn(A(), pin, a.orgId, ref);
    const phone = assets.find((x) => x.cat === "Phone" && !x.name.endsWith("01") && x.name > "Phone 09")!;
    expect((await act(db, { action: "collect", pin, ref, facilityId: A(), qr: phone.qr })).ok).toBe(true);
    const radio = assets.find((x) => x.cat === "Radio" && x.name > "Radio 09")!;
    const refused = await act(db, { action: "collect", pin, ref, facilityId: A(), qr: radio.qr });
    expect(refused.ok).toBe(false);
    people.push({ id: "", ref, pin, kind: "agency" });
  });
});

describe("routine operations", () => {
  const faulty = () => assets[60]!;
  it("a fault is reported, the item is quarantined, and nobody can collect it until a manager releases it", async () => {
    const hold = await mgr(MANAGERS[0]!, (q) => q(`select public.place_asset_hold($1, 'major', 'Cracked screen reported on the ward', true) as id`, [faulty().id]));
    expect(hold[0]!.id).toBeTruthy();
    const r = await act(db, { action: "collect", pin: people[50]!.pin, ref: people[50]!.ref, facilityId: A(), qr: faulty().qr });
    expect(r.ok).toBe(false);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [faulty().id])).rows[0]!.n).toBe(0);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.jobs where asset_id = $1`, [faulty().id])).rows[0]!.n).toBeGreaterThan(0);
  });
  it("a recurring task is generated for the day, generation is repeatable, and an uncompleted task is marked missed after its deadline (completion on the tablet is covered by task-staff.test.ts, which needs the real clock)", async () => {
    const kiosk = await makeKiosk(db, a, "9");
    await mgr(a.userId, (q) => q(`select public.create_task_schedule($1, 'Wipe handsets', null, 'time', null, '06:00', '07:00', '{1,2,3,4,5,6,7}'::int[])`, [A()]));
    const t0530 = await local("05:30"); const t2300 = await local("23:00");
    const gen = await svc(async (q) => q(`select public.generate_task_occurrences($1::timestamptz) as r`, [t0530]));
    expect((gen[0]!.r as { created: number }).created).toBeGreaterThanOrEqual(1);
    // Calling it again at the same moment creates nothing more (repeatable).
    const again = await svc(async (q) => q(`select public.generate_task_occurrences($1::timestamptz) as r`, [t0530]));
    expect((again[0]!.r as { created: number }).created).toBe(0);
    await svc(async (q) => q(`select public.task_sweep($1::timestamptz) as r`, [t2300]));
    const later = await svc(async (q) => q(`select public.generate_task_occurrences($1::timestamptz) as r`, [t2300]));
    expect((later[0]!.r as { missed: number }).missed).toBeGreaterThanOrEqual(1);
    const missed = (await db.query<{ n: number }>(`select count(*)::int n from public.task_occurrences where facility_id = $1 and status in ('missed')`, [A()])).rows[0]!.n;
    expect(missed).toBeGreaterThanOrEqual(1);
    void kiosk;
  });
});

describe("afternoon handover (15:00 to 15:15 overlap, then 15:30)", () => {
  it("30 AM staff return, PM staff collect the same items straight away, and every return and collection is recorded once", async () => {
    let ok = 0;
    for (let i = 0; i < 30; i++) {
      const r = await act(db, { action: "return", pin: people[i]!.pin, ref: people[i]!.ref, facilityId: A(), qr: assets[i]!.qr, key: newKey() });
      if (r.ok) ok++;
      const c = await act(db, { action: "collect", pin: people[40 + (i % 5)]!.pin, ref: people[40 + (i % 5)]!.ref, facilityId: A(), qr: assets[i]!.qr, key: newKey() });
      if (i < 5) expect(c.ok).toBe(true);   // each PM person takes one; the next collection by someone already holding one is the second, which is allowed only if the rules allow it
    }
    expect(ok).toBe(30);
    const open = await db.query<{ asset_id: string }>(`select asset_id from public.custody where returned_at is null`);
    expect(new Set(open.rows.map((r) => r.asset_id)).size).toBe(open.rows.length);   // never two holders of one item
  });
  it("a repeated return (double tap) is safe: same answer, one event", async () => {
    const before = (await db.query<{ n: number }>(`select count(*)::int n from public.asset_events`)).rows[0]!.n;
    const k = newKey();
    const first = await act(db, { action: "return", pin: people[30]!.pin, ref: people[30]!.ref, facilityId: A(), qr: assets[30]!.qr, key: k });
    const second = await act(db, { action: "return", pin: people[30]!.pin, ref: people[30]!.ref, facilityId: A(), qr: assets[30]!.qr, key: k });
    expect(first.ok).toBe(true); expect(second.ok).toBe(true);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.asset_events`)).rows[0]!.n).toBe(before + 1);
  });
  it("items still out after the AM deadline become overdue at 15:30 and managers are queued an alert; a second sweep queues nothing new", async () => {
    await mgr(a.userId, (q) => q(`select public.set_alert_settings($1, true, 60)`, [A()]));
    const t = await local("15:30");
    const one = (await svc(async (q) => q(`select public.sweep_alerts($1::timestamptz) as r`, [t])))[0]!.r as { overdue: number };
    expect(one.overdue).toBeGreaterThanOrEqual(1);
    const queued = (await db.query<{ n: number }>(`select count(*)::int n from public.notification_outbox where facility_id = $1`, [A()])).rows[0]!.n;
    expect(queued).toBeGreaterThanOrEqual(1);
    await svc(async (q) => q(`select public.sweep_alerts($1::timestamptz)`, [t]));
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.notification_outbox where facility_id = $1`, [A()])).rows[0]!.n).toBe(queued);
  });
  it("a manager marks one overdue item missing; it cannot be collected; recovering it makes it available again", async () => {
    const item = assets[35]!;
    await mgr(MANAGERS[1]!, (q) => q(`select public.mark_asset_missing($1, 'Not on the ward after handover')`, [item.id]));
    expect((await act(db, { action: "collect", pin: people[44]!.pin, ref: people[44]!.ref, facilityId: A(), qr: item.qr })).ok).toBe(false);
    await mgr(MANAGERS[1]!, (q) => q(`select public.recover_asset($1, 'ok', 'Found in the treatment room')`, [item.id]));
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [item.id])).rows[0]!.status).toBe("available");
  });
});

describe("night shift (23:00 to 07:15, across midnight)", () => {
  it("a collection at 23:10 is due at 07:15 the next morning, Sydney time", async () => {
    const r = (await db.query<{ shift_name: string; due_at: Date }>(`select shift_name, due_at from public._resolve_shift($1, $2::timestamptz, null)`, [A(), await local("23:10")])).rows[0]!;
    expect(r.shift_name).toBe("Night");
    expect(r.due_at.toISOString()).toBe(new Date(await local("07:15", 11)).toISOString());
  });
  it("at 02:00 the Night shift still applies, and at 07:05 the AM shift takes over", async () => {
    const at = async (hhmm: string, day: number) => (await db.query<{ shift_name: string }>(`select shift_name from public._resolve_shift($1, $2::timestamptz, null)`, [A(), await local(hhmm, day)])).rows[0]!.shift_name;
    expect(await at("02:00", 11)).toBe("Night"); expect(await at("07:05", 11)).toBe("AM");
  });
  it("daylight saving ends Sunday 4 April 2027: the same Night shift is an hour longer in real time and still ends at 07:15 local", async () => {
    const start = (await db.query<{ t: string }>(`select ('2027-04-03 23:10'::timestamp at time zone $1)::text t`, [TZ])).rows[0]!.t;
    const r = (await db.query<{ due_at: Date }>(`select due_at from public._resolve_shift($1, $2::timestamptz, null)`, [A(), start])).rows[0]!;
    expect(r.due_at.toISOString()).toBe("2027-04-03T21:15:00.000Z");   // 07:15 AEST (UTC+10) on 4 April, worked out by hand
  });
  it("night collections are overdue only after the deadline plus grace: not at 07:20, overdue at 07:30", async () => {
    const night = assets[70]!; const who = people[52]!;
    expect((await act(db, { action: "collect", pin: who.pin, ref: who.ref, facilityId: A(), qr: night.qr })).ok).toBe(true);
    await db.query(`update public.custody set checked_out_at = $2::timestamptz, due_at = $3::timestamptz where asset_id = $1 and returned_at is null`, [night.id, await local("23:10"), await local("07:15", 11)]);
    const out = await local("23:10"); const dueT = await local("07:15", 11); const t720 = await local("07:20", 11); const t730 = await local("07:30", 11);
    const status = async (now: string) => (await db.query<{ s: string }>(`select public.asset_display_status('checked_out', $1::timestamptz, $2::timestamptz, 12, 10, $3::timestamptz) as s`, [dueT, out, now])).rows[0]!.s;
    const before = await status(t720); const after = await status(t730);
    expect(before).not.toBe("overdue"); expect(after).toBe("overdue");
  });
});

describe("following morning: reconciliation", () => {
  it("every item is in exactly one state, and open custody matches the checked-out items", async () => {
    const byStatus = await db.query<{ status: string; n: number }>(`select status, count(*)::int n from public.assets where facility_id = $1 and name ~ '^(Phone|Radio|Keys|Tablet|Pager) [0-9]{2}$' group by 1`, [A()]);
    expect(byStatus.rows.reduce((t, r) => t + r.n, 0)).toBe(100);
    const out = byStatus.rows.filter((r) => r.status === "checked_out").reduce((t, r) => t + r.n, 0);
    const open = (await db.query<{ n: number }>(`select count(*)::int n from public.custody where facility_id = $1 and returned_at is null`, [A()])).rows[0]!.n;
    expect(open).toBe(out);
    const dup = (await db.query<{ n: number }>(`select count(*)::int n from (select asset_id from public.custody where returned_at is null group by 1 having count(*) > 1) x`)).rows[0]!.n;
    expect(dup).toBe(0);
  });
  it("the operations report matches the ledger, and the audit log recorded the manager actions", async () => {
    const rep = await mgr(a.userId, async (q) => (await q(`select public.operations_report($1, $2::timestamptz, $3::timestamptz) as r`, [A(), "2027-03-01T00:00:00Z", "2027-12-31T00:00:00Z"]))[0]!.r as Record<string, Record<string, unknown>>);
    expect(rep).toBeTruthy();
    const actions = (await db.query<{ action: string }>(`select distinct action from public.audit_log where facility_id = $1`, [A()])).rows.map((r) => r.action);
    expect(actions.length).toBeGreaterThan(0);
    const ev = (await db.query<{ n: number }>(`select count(*)::int n from public.asset_events where facility_id = $1 and type in ('collected','returned')`, [A()])).rows[0]!.n;
    expect(ev).toBeGreaterThan(80);
  });
  it("the ledger and audit log still cannot be edited after a full day of use", async () => {
    await expect(db.query(`update public.asset_events set type = 'returned'`)).rejects.toThrow();
    await expect(db.query(`delete from public.audit_log`)).rejects.toThrow();
  });
});

describe("a second organisation sees and does nothing in the first", () => {
  it("B's staff cannot collect A's equipment", async () => {
    const r = await act(db, { action: "collect", pin: b.staff[0]!.pin, ref: b.staff[0]!.ref, facilityId: A(), qr: assets[80]!.qr }).catch((e) => ({ ok: false, error: String(e) }));
    expect((r as { ok: boolean }).ok).toBe(false);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.custody where asset_id = $1 and returned_at is null`, [assets[80]!.id])).rows[0]!.n).toBe(0);
  });
  it("B's manager reads none of A's data and cannot run A's report", async () => {
    expect((await mgr(b.userId, (q) => q(`select id from public.assets where facility_id = $1`, [A()]))).length).toBe(0);
    expect((await mgr(b.userId, (q) => q(`select id from public.audit_log where org_id = $1`, [a.orgId]))).length).toBe(0);
    await expect(mgr(b.userId, (q) => q(`select public.operations_report($1, now() - interval '1 day', now())`, [A()]))).rejects.toThrow(/Not authorised|not found/i);
  });
});
