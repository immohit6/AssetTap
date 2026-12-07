import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { PEPPER, act, buildFixtures, createDb, makeKiosk, registerSignIn, withRole, type Fixtures } from "./helpers";
import { generateSetupCode, hashBadge, hashSetupCode, hashSignIn } from "@/lib/pin";
import { generateGuestRef } from "@/lib/guests";

let db: PGlite;
let f: Fixtures;
let kiosk = "";
let annex = "";                     // a second facility in the same organisation
const ADMIN = "dddddddd-0000-4000-8000-0000000000c1";
const FM = "dddddddd-0000-4000-8000-0000000000c2";          // facility_manager granted facility A
const FM_OTHER = "dddddddd-0000-4000-8000-0000000000c3";    // facility_manager with no grant
const VIEWER = "dddddddd-0000-4000-8000-0000000000c4";
const COORD = "dddddddd-0000-4000-8000-0000000000c5";       // shift_coordinator granted facility A
const COORD_NONE = "dddddddd-0000-4000-8000-0000000000c6";  // shift_coordinator with no grant
const OWNER = () => f.a.userId;
const A = () => f.a;

type Row = Record<string, unknown>;
const mgr = <T>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));
const svc = <T>(fn: (q: (sql: string, p?: unknown[]) => Promise<Row[]>) => Promise<T>) =>
  withRole(db, "service_role", null, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Row[]));

const iso = (offsetMin: number) => new Date(Date.now() + offsetMin * 60_000).toISOString();
let pinCounter = 400100;
let tagCounter = 0;

async function mkAsset(facility: string, name: string, category: string, user = OWNER()) {
  const r = await mgr(user, (q) => q(`select public.create_asset($1, $2, $3) as r`, [facility, name, category]));
  const id = (r[0]!.r as { id: string }).id;
  const qr = (await db.query<{ qr_token: string }>(`select qr_token from public.assets where id = $1`, [id])).rows[0]!.qr_token;
  return { id, qr };
}

interface Guest { staffId: string; ref: string; pin: string; code: string; personId: string }
interface RegisterOpts {
  user?: string; facility?: string; name?: string; category?: string; agency?: string | null; ref?: string;
  starts?: string; expires?: string; preset?: string; cats?: string[]; assets?: string[]; reason?: string | null; code?: string; setPin?: boolean;
}
/** Register a guest the way the server does (generated ID, hashed setup code), then optionally let them set their own PIN. */
async function register(o: RegisterOpts = {}): Promise<Guest> {
  const facility = o.facility ?? A().facilityId;
  const ref = o.ref ?? generateGuestRef();
  const code = o.code ?? generateSetupCode();
  const category = o.category ?? "agency";
  const r = await mgr(o.user ?? OWNER(), (q) => q(
    `select public.guest_register($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz, $9, $10::text[], $11::uuid[], $12) as r`,
    [facility, o.name ?? `Guest ${++tagCounter}`, category, o.agency === undefined ? (category === "agency" ? "Acme Nursing" : null) : o.agency, ref,
      hashSetupCode(PEPPER, A().orgId, ref, code), o.starts ?? iso(0), o.expires ?? iso(8 * 60), o.preset ?? "8h",
      o.cats ?? ["phone"], o.assets ?? [], o.reason ?? null]));
  const staffId = (r[0]!.r as { staff_id: string }).staff_id;
  const personId = (await db.query<{ person_id: string }>(`select person_id from public.staff where id = $1`, [staffId])).rows[0]!.person_id;
  const pin = String(++pinCounter);
  if (o.setPin !== false) await setPin({ facility, ref, code, pin });
  return { staffId, ref, pin, code, personId };
}
async function setPin(g: { facility?: string; ref: string; code: string; pin: string }) {
  const res = await svc((q) => q(`select public.complete_pin_setup($1, $2, $3, $4, 'src:setup') as r`,
    [g.facility ?? A().facilityId, g.ref, hashSetupCode(PEPPER, A().orgId, g.ref, g.code), hashSignIn(PEPPER, A().orgId, g.ref, g.pin)]));
  registerSignIn(g.facility ?? A().facilityId, g.pin, A().orgId, g.ref);
  return res[0]!.r as { ok: boolean; code?: string };
}
/** Pretend time has passed: move a guest's period (triggers off for this one test-only statement). */
async function moveWindow(staffId: string, startsMinAgo: number, endsInMin: number) {
  await db.exec(`set session_replication_role = replica;
    update public.staff_access_periods set starts_at = now() - interval '${startsMinAgo} minutes', expires_at = now() + interval '${endsInMin} minutes'
     where staff_id = '${staffId}' and revoked_at is null;
    set session_replication_role = origin;`);
}
const expire = (staffId: string) => moveWindow(staffId, 120, -1);
const revoke = (staffId: string, user = OWNER(), reason = "Left early") =>
  mgr(user, (q) => q(`select public.guest_revoke($1, $2) as r`, [staffId, reason]));
const status = async (staffId: string) =>
  (await db.query<{ s: string }>(`select public._staff_access_state($1, clock_timestamp()) as s`, [staffId])).rows[0]!.s;
const collect = (g: Guest, qr: string, o: { facilityId?: string } = {}) =>
  act(db, { action: "collect", pin: g.pin, ref: g.ref, facilityId: o.facilityId ?? A().facilityId, qr });
const ret = (g: Guest, qr: string) => act(db, { action: "return", pin: g.pin, ref: g.ref, facilityId: A().facilityId, qr });
const lookup = (g: Guest, qr: string) => act(db, { action: "lookup", pin: g.pin, ref: g.ref, facilityId: A().facilityId, qr });

let phone1: { id: string; qr: string }, phone2: { id: string; qr: string }, radio: { id: string; qr: string }, key: { id: string; qr: string };
let annexPhone: { id: string; qr: string };

beforeAll(async () => {
  db = await createDb();
  f = await buildFixtures(db);
  kiosk = await makeKiosk(db, f.a);
  for (const [k, id] of [["gadmin", ADMIN], ["gfm", FM], ["gfmo", FM_OTHER], ["gview", VIEWER], ["gcoord", COORD], ["gcoordn", COORD_NONE]] as const)
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $7, 'org_admin'), ($2, $7, 'facility_manager'), ($3, $7, 'facility_manager'),
    ($4, $7, 'viewer'), ($5, $7, 'shift_coordinator'), ($6, $7, 'shift_coordinator')`, [ADMIN, FM, FM_OTHER, VIEWER, COORD, COORD_NONE, A().orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) select u, $2, $3 from unnest($1::uuid[]) u`, [[FM, VIEWER, COORD], A().orgId, A().facilityId]);
  annex = (await mgr(OWNER(), (q) => q(`select public.create_facility($1, 'Annexe', 'Australia/Melbourne') as id`, [A().orgId])))[0]!.id as string;
  phone1 = await mkAsset(A().facilityId, "Guest Phone 1", "Phone");
  phone2 = await mkAsset(A().facilityId, "Guest Phone 2", "Phone");
  radio = await mkAsset(A().facilityId, "Guest Radio", "Radio");
  key = await mkAsset(A().facilityId, "Guest Key", "Keys");
  annexPhone = await mkAsset(annex, "Annexe Phone", "Phone");
});
afterAll(async () => { await db.close(); });

describe("registering a guest", () => {
  it("creates a person with a generated Employee ID, a single-use setup code and one access period, and audits it", async () => {
    const g = await register({ setPin: false, reason: "Cover for sick leave", category: "agency", agency: "Acme Nursing" });
    expect(g.ref).toMatch(/^G-[A-HJ-NP-Z2-9]{6}$/);
    const s = (await db.query<Row>(`select s.category, s.agency_name, s.active, p.credential_state from public.staff s join public.people p on p.id = s.person_id where s.id = $1`, [g.staffId])).rows[0]!;
    expect(s).toMatchObject({ category: "agency", agency_name: "Acme Nursing", active: true, credential_state: "setup_pending" });
    const p = (await db.query<Row>(`select * from public.staff_access_periods where staff_id = $1`, [g.staffId])).rows;
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ preset: "8h", reason: "Cover for sick leave", allowed_categories: ["phone"] });
    expect(p[0]!.authorised_by).toBe(OWNER());
    expect(String(p[0]!.authorised_by_email)).toContain("@");
    const log = (await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'guest_registered' and subject_id = $1`, [g.staffId])).rows;
    expect(log).toHaveLength(1);
    expect(log[0]!.detail).toContain("agency (Acme Nursing)");
    // single use: the code works once, then never again
    expect((await setPin({ ref: g.ref, code: g.code, pin: "654321" })).ok).toBe(true);
    expect((await setPin({ ref: g.ref, code: g.code, pin: "654322" })).code).toBe("setup_invalid");
  });

  it("accepts all four categories; the three guest kinds are time-limited, permanent needs no period", async () => {
    for (const category of ["temporary", "new_starter"] as const) {
      const g = await register({ category, setPin: false });
      expect((await db.query<Row>(`select category, agency_name from public.staff where id = $1`, [g.staffId])).rows[0]).toMatchObject({ category, agency_name: null });
    }
    const perm = await register({ category: "permanent", setPin: false });
    expect((await db.query<Row>(`select count(*)::int n from public.staff_access_periods where staff_id = $1`, [perm.staffId])).rows[0]!.n).toBe(0);
    expect(await status(perm.staffId)).toBe("permanent");
  });

  it("rejects bad input: agency name, typed IDs, windows, presets and empty equipment", async () => {
    await expect(register({ category: "agency", agency: null })).rejects.toThrow(/agency name/i);
    await expect(register({ ref: "EMP-1" })).rejects.toThrow(/Invalid guest Employee ID/);
    await expect(register({ ref: "g-abcdef" })).rejects.toThrow(/Invalid guest Employee ID/);
    await expect(register({ name: "  " })).rejects.toThrow(/full name/);
    await expect(register({ category: "casual" })).rejects.toThrow(/staff category/);
    await expect(register({ starts: iso(-60), expires: iso(60) })).rejects.toThrow(/past/);
    await expect(register({ starts: iso(0), expires: iso(5) })).rejects.toThrow(/15 minutes/);
    await expect(register({ starts: iso(0), expires: iso(91 * 24 * 60) })).rejects.toThrow(/90 days/);
    await expect(register({ starts: iso(70 * 24 * 60), expires: iso(71 * 24 * 60) })).rejects.toThrow(/60 days/);
    await expect(register({ preset: "forever" })).rejects.toThrow(/how long/);
    await expect(register({ cats: [], assets: [] })).rejects.toThrow(/at least one equipment/);
    await expect(register({ cats: ["  "], assets: [] })).rejects.toThrow(/at least one equipment/);
    await expect(register({ cats: [], assets: [annexPhone.id] })).rejects.toThrow(/not at this facility/);
  });

  it("gives every guest a different ID even when names match, and refuses an ID already in use", async () => {
    const a = await register({ name: "Sam Agency", setPin: false });
    const b = await register({ name: "Sam Agency", setPin: false });
    expect(a.ref).not.toBe(b.ref);
    await expect(register({ ref: a.ref })).rejects.toThrow(/duplicate key|unique/i);
  });

  it("is limited to authorised people: owners, admins, granted managers and delegated coordinators only", async () => {
    for (const user of [OWNER(), ADMIN, FM, COORD]) await expect(register({ user, setPin: false })).resolves.toBeTruthy();
    for (const [name, user] of [["viewer", VIEWER], ["manager without a grant", FM_OTHER], ["coordinator without a grant", COORD_NONE], ["another organisation", f.b.userId]] as const)
      await expect(register({ user, setPin: false }), name).rejects.toThrow(/Not authorised/);
    for (const role of ["anon", "service_role"] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.guest_register(uuid,text,text,text,text,text,timestamptz,timestamptz,text,text[],uuid[],text)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(false);
    }
  });

  it("a delegated coordinator can register temporary staff but cannot add permanent staff or make anyone permanent", async () => {
    await expect(register({ user: COORD, category: "permanent", setPin: false })).rejects.toThrow(/Not authorised/);
    const g = await register({ user: COORD, setPin: false });
    await expect(mgr(COORD, (q) => q(`select public.guest_convert_permanent($1, 'Hired today')`, [g.staffId]))).rejects.toThrow(/Not authorised/);
    // and a coordinator is not a manager in any other sense
    await expect(mgr(COORD, (q) => q(`select public.create_asset($1, 'Sneaky', 'Phone')`, [A().facilityId]))).rejects.toThrow(/Not authorised/);
    await expect(mgr(COORD, (q) => q(`select public.set_member_role($1, $2, 'owner')`, [A().orgId, COORD]))).rejects.toThrow(/Not authorised/);
    await expect(mgr(COORD, (q) => q(`select public.create_staff($1, 'X', 'X1', $2)`, [A().facilityId, "0".repeat(64)]))).rejects.toThrow(/Not authorised/);
  });

  it("an owner can delegate the coordinator role, and only an owner or administrator can", async () => {
    await mgr(OWNER(), (q) => q(`select public.set_member_role($1, $2, 'shift_coordinator')`, [A().orgId, VIEWER]));
    expect((await db.query<{ role: string }>(`select role from public.memberships where user_id = $1`, [VIEWER])).rows[0]!.role).toBe("shift_coordinator");
    await mgr(OWNER(), (q) => q(`select public.set_member_role($1, $2, 'viewer')`, [A().orgId, VIEWER]));
    await expect(mgr(COORD, (q) => q(`select public.set_member_role($1, $2, 'shift_coordinator')`, [A().orgId, VIEWER]))).rejects.toThrow(/Not authorised/);
  });
});

describe("only registered, active, authorised people can act", () => {
  it("a QR label alone never collects, and wrong credentials are rejected", async () => {
    const g = await register({});
    expect(await act(db, { action: "collect", pin: "999999", ref: g.ref, facilityId: A().facilityId, qr: phone1.qr })).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(await act(db, { action: "collect", pin: g.pin, ref: "G-ZZZZZZ", facilityId: A().facilityId, qr: phone1.qr })).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(await act(db, { action: "collect", pin: g.pin, ref: "someone-else", facilityId: A().facilityId, qr: phone1.qr })).toMatchObject({ ok: false, code: "invalid_pin" });
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone1.id])).rows[0]!.status).toBe("available");
    // an unknown stranger cannot register themselves: the only door is the manager function
    await expect(mgr(f.b.userId, (q) => q(`select public.guest_register($1, 'Stranger', 'temporary', null, 'G-ABCDEF', $2, now(), now() + interval '2 hours', '8h', '{phone}', '{}', null)`, [A().facilityId, "1".repeat(64)]))).rejects.toThrow(/Not authorised/);
  });

  it("a guest who has not set a PIN cannot sign in, even with a valid period", async () => {
    const g = await register({ setPin: false });
    expect(await collect({ ...g, pin: "123456" }, phone1.qr)).toMatchObject({ ok: false, code: "invalid_pin" });
  });

  it("an active guest collects permitted equipment and returns it", async () => {
    const g = await register({ cats: ["phone"] });
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    expect(await ret(g, phone1.qr)).toMatchObject({ ok: true });
  });

  it("restricted equipment needs explicit authorisation: a category, or the individual item", async () => {
    const g = await register({ cats: ["phone"] });
    for (const item of [radio, key]) expect(await collect(g, item.qr)).toMatchObject({ ok: false, code: "not_permitted" });
    expect(await lookup(g, radio.qr)).toMatchObject({ ok: false, code: "not_permitted" });
    expect(await lookup(g, phone1.qr)).toMatchObject({ ok: true, state: "available" });
    const h = await register({ cats: [], assets: [key.id] });
    expect(await collect(h, phone1.qr)).toMatchObject({ ok: false, code: "not_permitted" });
    expect(await collect(h, key.qr)).toMatchObject({ ok: true });
    expect(await ret(h, key.qr)).toMatchObject({ ok: true });
    const e = (await db.query<{ n: number }>(`select count(*)::int n from public.asset_events where asset_id = $1 and type = 'collected'`, [radio.id])).rows[0]!.n;
    expect(e).toBe(0);
  });

  it("category matching ignores case and spaces, and an unnamed category can only be allowed one item at a time", async () => {
    const odd = await mkAsset(A().facilityId, "Unnamed thing", "");
    const g = await register({ cats: ["  PHONE "] });
    expect(await collect(g, phone2.qr)).toMatchObject({ ok: true });
    expect(await ret(g, phone2.qr)).toMatchObject({ ok: true });
    expect(await collect(g, odd.qr)).toMatchObject({ ok: false, code: "not_permitted" });
    const h = await register({ cats: [], assets: [odd.id] });
    expect(await collect(h, odd.qr)).toMatchObject({ ok: true });
    expect(await ret(h, odd.qr)).toMatchObject({ ok: true });
  });

  it("the tablet only lists what the guest is allowed to take", async () => {
    const g = await register({ cats: ["radio"] });
    const r = await act(db, { action: "lookup", pin: g.pin, ref: g.ref, facilityId: A().facilityId, kioskId: kiosk });
    expect(r.ok).toBe(true);
    const names = ((r.available ?? []) as unknown as { name: string }[]).map((x) => x.name);
    expect(names).toEqual(["Guest Radio"]);
    expect(r).toMatchObject({ return_only: false });
    expect(r.access_expires_at).toBeTruthy();
  });

  it("access that has not started yet allows nothing, but a PIN can be set in advance", async () => {
    const g = await register({ starts: iso(120), expires: iso(120 + 480), setPin: false });
    expect(await status(g.staffId)).toBe("scheduled");
    expect((await setPin({ ref: g.ref, code: g.code, pin: String(++pinCounter) })).ok).toBe(true);
    const gg = { ...g, pin: String(pinCounter) };
    expect(await collect(gg, phone1.qr)).toMatchObject({ ok: false, code: "access_not_started" });
    expect(await lookup(gg, phone1.qr)).toMatchObject({ ok: false, code: "access_not_started" });
    expect(await act(db, { action: "lookup", pin: gg.pin, ref: gg.ref, facilityId: A().facilityId, kioskId: kiosk })).toMatchObject({ ok: false, code: "access_not_started" });
    await moveWindow(g.staffId, 1, 60);   // the start time arrives: no job runs, the very next request works
    expect(await collect(gg, phone1.qr)).toMatchObject({ ok: true });
    expect(await ret(gg, phone1.qr)).toMatchObject({ ok: true });
  });

  it("a deactivated guest cannot sign in at all, and a manager can still return what they held", async () => {
    const g = await register({});
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    await mgr(OWNER(), (q) => q(`select public.set_staff_active($1, false)`, [g.staffId]));
    expect(await ret(g, phone1.qr)).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(await collect(g, phone2.qr)).toMatchObject({ ok: false, code: "invalid_pin" });
    await mgr(OWNER(), (q) => q(`select public.manager_asset_action($1, 'force_return', 'Guest left')`, [phone1.id]));
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone1.id])).rows[0]!.status).toBe("available");
  });

  it("guests are limited to their own facility", async () => {
    const g = await register({ cats: ["phone"] });
    registerSignIn(annex, g.pin, A().orgId, g.ref);
    expect(await act(db, { action: "collect", pin: g.pin, ref: g.ref, facilityId: annex, qr: annexPhone.qr })).toMatchObject({ ok: false, code: "invalid_pin" });
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [annexPhone.id])).rows[0]!.status).toBe("available");
    // and a manager of another facility cannot authorise someone into this one
    await expect(register({ user: FM, facility: annex, setPin: false })).rejects.toThrow(/Not authorised/);
  });

  it("their access is checked against the clock on every request: an expired guest is stopped without any scheduled job", async () => {
    const g = await register({ cats: ["phone"] });
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    await expire(g.staffId);
    expect(await status(g.staffId)).toBe("expired");
    expect(await collect(g, phone2.qr)).toMatchObject({ ok: false, code: "access_ended" });
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.notification_outbox where kind = 'guest_access_ended'`)).rows[0]!.n).toBe(0);   // no job has run
    await mgr(OWNER(), (q) => q(`select public.manager_asset_action($1, 'force_return', 'cleanup')`, [phone1.id]));
  });
});

describe("expired and revoked guests: return-only", () => {
  it("can return and report a fault on what they hold, and nothing else", async () => {
    const g = await register({ cats: ["phone", "radio"] });
    const h = await register({ cats: ["phone"] });
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    expect(await collect(g, radio.qr)).toMatchObject({ ok: true });
    expect(await collect(h, phone2.qr)).toMatchObject({ ok: true });
    await expire(g.staffId);

    expect(await collect(g, key.qr)).toMatchObject({ ok: false, code: "access_ended" });
    expect(await lookup(g, key.qr)).toMatchObject({ ok: false, code: "access_ended" });
    expect(await lookup(g, phone1.qr)).toMatchObject({ ok: true, state: "held_by_you", return_only: true });

    const k = await act(db, { action: "lookup", pin: g.pin, ref: g.ref, facilityId: A().facilityId, kioskId: kiosk });
    expect(k).toMatchObject({ ok: true, return_only: true, available: [], incoming: [] });
    expect((k.held as unknown[]).length).toBe(2);

    // cannot hand over, cannot report a fault on someone else's item
    expect(await act(db, { action: "offer_transfer", pin: g.pin, ref: g.ref, facilityId: A().facilityId, qr: phone1.qr, toRef: A().staff[0]!.ref })).toMatchObject({ ok: false, code: "access_ended" });
    expect(await act(db, { action: "report_fault", pin: g.pin, ref: g.ref, facilityId: A().facilityId, qr: phone2.qr })).toMatchObject({ ok: false, code: "access_ended" });
    expect(await act(db, { action: "report_fault", pin: g.pin, ref: g.ref, facilityId: A().facilityId, qr: key.qr })).toMatchObject({ ok: false, code: "access_ended" });

    // can return, and can report a fault on something they hold
    expect(await ret(g, phone1.qr)).toMatchObject({ ok: true });
    expect(await act(db, { action: "report_fault", pin: g.pin, ref: g.ref, facilityId: A().facilityId, qr: radio.qr })).toMatchObject({ ok: true });
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.custody where staff_id = $1 and returned_at is null`, [g.staffId])).rows[0]!.n).toBe(0);
    await mgr(OWNER(), (q) => q(`select public.manager_asset_action($1, 'resolve_fault', null)`, [radio.id]));
    await ret(h, phone2.qr);
  });

  it("a revoked guest is stopped on the very next request, and can still return", async () => {
    const g = await register({ cats: ["phone"] });
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    const r = (await revoke(g.staffId))[0]!.r as { still_holding: number; revoked_periods: number };
    expect(r).toMatchObject({ still_holding: 1, revoked_periods: 1 });
    expect(await status(g.staffId)).toBe("revoked");
    expect(await collect(g, phone2.qr)).toMatchObject({ ok: false, code: "access_ended" });
    expect(await ret(g, phone1.qr)).toMatchObject({ ok: true });
  });

  it("a hand-over offered before access ended cannot be accepted afterwards, and an offer to a revoked guest is cancelled", async () => {
    const giver = A().staff[0]!;
    const g = await register({ cats: ["phone"] });
    expect(await act(db, { action: "collect", pin: giver.pin, facilityId: A().facilityId, qr: phone1.qr })).toMatchObject({ ok: true });
    expect(await act(db, { action: "offer_transfer", pin: giver.pin, facilityId: A().facilityId, qr: phone1.qr, toRef: g.ref })).toMatchObject({ ok: true });
    await revoke(g.staffId);
    expect((await db.query<{ status: string }>(`select status from public.transfers where asset_id = $1 order by requested_at desc limit 1`, [phone1.id])).rows[0]!.status).toBe("cancelled");
    expect(await act(db, { action: "accept_transfer", pin: g.pin, ref: g.ref, facilityId: A().facilityId, qr: phone1.qr })).toMatchObject({ ok: false });
    await act(db, { action: "return", pin: giver.pin, facilityId: A().facilityId, qr: phone1.qr });

    const h = await register({ cats: ["phone"] });
    expect(await act(db, { action: "collect", pin: giver.pin, facilityId: A().facilityId, qr: phone2.qr })).toMatchObject({ ok: true });
    expect(await act(db, { action: "offer_transfer", pin: giver.pin, facilityId: A().facilityId, qr: phone2.qr, toRef: h.ref })).toMatchObject({ ok: true });
    await expire(h.staffId);
    expect(await act(db, { action: "accept_transfer", pin: h.pin, ref: h.ref, facilityId: A().facilityId, qr: phone2.qr })).toMatchObject({ ok: false, code: "access_ended" });
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.custody where staff_id = $1`, [h.staffId])).rows[0]!.n).toBe(0);
    await act(db, { action: "return", pin: giver.pin, facilityId: A().facilityId, qr: phone2.qr });
  });
});

describe("hand-overs and manager moves respect guest permissions", () => {
  it("colleagues can offer to a permitted guest; an unauthorised or expired guest looks like 'not found'", async () => {
    const giver = A().staff[1]!;
    const g = await register({ cats: ["phone"] });
    await act(db, { action: "collect", pin: giver.pin, facilityId: A().facilityId, qr: radio.qr });
    expect(await act(db, { action: "offer_transfer", pin: giver.pin, facilityId: A().facilityId, qr: radio.qr, toRef: g.ref })).toMatchObject({ ok: false, code: "receiver_unknown" });
    await act(db, { action: "return", pin: giver.pin, facilityId: A().facilityId, qr: radio.qr });

    await act(db, { action: "collect", pin: giver.pin, facilityId: A().facilityId, qr: phone1.qr });
    expect(await act(db, { action: "offer_transfer", pin: giver.pin, facilityId: A().facilityId, qr: phone1.qr, toRef: g.ref })).toMatchObject({ ok: true });
    expect(await act(db, { action: "accept_transfer", pin: g.pin, ref: g.ref, facilityId: A().facilityId, qr: phone1.qr })).toMatchObject({ ok: true });
    expect(await ret(g, phone1.qr)).toMatchObject({ ok: true });

    await act(db, { action: "collect", pin: giver.pin, facilityId: A().facilityId, qr: phone1.qr });
    await expire(g.staffId);
    expect(await act(db, { action: "offer_transfer", pin: giver.pin, facilityId: A().facilityId, qr: phone1.qr, toRef: g.ref })).toMatchObject({ ok: false, code: "receiver_unknown" });
    await act(db, { action: "return", pin: giver.pin, facilityId: A().facilityId, qr: phone1.qr });
  });

  it("a manager cannot move an item to a guest who may not hold it, but can to one who may", async () => {
    const giver = A().staff[2]!;
    await act(db, { action: "collect", pin: giver.pin, facilityId: A().facilityId, qr: key.qr });
    const g = await register({ cats: ["phone"] });
    await expect(mgr(OWNER(), (q) => q(`select public.manager_transfer($1, $2, null)`, [key.id, g.staffId]))).rejects.toThrow(/does not allow them to hold/);
    const h = await register({ cats: ["keys"] });
    await mgr(OWNER(), (q) => q(`select public.manager_transfer($1, $2, null)`, [key.id, h.staffId]));
    expect((await db.query<{ staff_id: string }>(`select staff_id from public.custody where asset_id = $1 and returned_at is null`, [key.id])).rows[0]!.staff_id).toBe(h.staffId);
    await expire(h.staffId);
    await ret(h, key.qr);
  });
});

describe("it cannot be bypassed through the database or the API", () => {
  it("a custody row cannot be created for a guest without access, whatever code path tries", async () => {
    const g = await register({ cats: ["phone"] });
    const insert = (asset: string) => db.query(
      `insert into public.custody (org_id, facility_id, asset_id, staff_id, checked_out_at) values ($1, $2, $3, $4, now())`, [A().orgId, A().facilityId, asset, g.staffId]);
    await expect(insert(radio.id)).rejects.toThrow(/does not allow them to hold/);       // wrong equipment
    await expire(g.staffId);
    await expect(insert(phone1.id)).rejects.toThrow(/does not allow them to hold/);      // right equipment, expired
    await db.exec(`select 1`);
  });

  it("no signed-in or public role can read or change guest data directly", async () => {
    const g = await register({ cats: ["phone"] });
    for (const role of ["authenticated", "anon"] as const) {
      await expect(withRole(db, role, role === "anon" ? null : OWNER(), (tx) => tx.query(`select * from public.staff_access_periods`))).rejects.toThrow(/permission denied/);
      await expect(withRole(db, role, role === "anon" ? null : OWNER(), (tx) => tx.query(`update public.staff_access_periods set expires_at = now() + interval '90 days'`))).rejects.toThrow(/permission denied/);
      await expect(withRole(db, role, role === "anon" ? null : OWNER(), (tx) => tx.query(`update public.staff set category = 'permanent' where id = $1`, [g.staffId]))).rejects.toThrow(/permission denied/);
      await expect(withRole(db, role, role === "anon" ? null : OWNER(), (tx) => tx.query(`insert into public.custody (org_id, facility_id, asset_id, staff_id) values ($1, $2, $3, $4)`, [A().orgId, A().facilityId, phone1.id, g.staffId]))).rejects.toThrow(/permission denied/);
    }
    for (const sig of ["public.perform_asset_action(text,text,text,text,text,text,uuid,uuid,text,text,text)", "public.complete_pin_setup(uuid,text,text,text,text)"]) {
      for (const role of ["anon", "authenticated"] as const) {
        const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, '${sig}', 'execute') as ok`, [role]);
        expect(r.rows[0]!.ok, `${role} ${sig}`).toBe(false);
      }
    }
  });

  it("history cannot be rewritten even by someone with database access", async () => {
    const g = await register({});
    await expect(db.query(`delete from public.staff_access_periods where staff_id = $1`, [g.staffId])).rejects.toThrow(/cannot be deleted/);
    await expect(db.query(`truncate public.staff_access_periods`)).rejects.toThrow(/cannot be deleted/);
    await expect(db.query(`update public.staff_access_periods set starts_at = starts_at - interval '1 day' where staff_id = $1`, [g.staffId])).rejects.toThrow(/Only the end time/);
    await expect(db.query(`update public.staff_access_periods set authorised_by = $2 where staff_id = $1`, [g.staffId, ADMIN])).rejects.toThrow(/Only the end time/);
    await revoke(g.staffId);
    await expect(db.query(`update public.staff_access_periods set expires_at = now() + interval '5 days' where staff_id = $1`, [g.staffId])).rejects.toThrow(/revoked access period/);
  });

  it("guests cannot obtain management privileges: a guest has no manager account and no manager function accepts them", async () => {
    const g = await register({});
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.memberships where user_id::text = $1 or org_id is null`, [g.personId])).rows[0]!.n).toBe(0);
    // the guest's staff id / person id presented as a user id gets nothing from any manager function
    for (const id of [g.staffId, g.personId]) {
      await expect(mgr(id, (q) => q(`select public.guest_extend($1, now() + interval '2 days', 'x')`, [g.staffId]))).rejects.toThrow(/Not authorised/);
      await expect(mgr(id, (q) => q(`select public.create_asset($1, 'Mine', 'Phone')`, [A().facilityId]))).rejects.toThrow(/Not authorised/);
    }
  });

  it("assigning a guest to another facility as ordinary staff is refused", async () => {
    const g = await register({});
    await expect(mgr(OWNER(), (q) => q(`select public.assign_staff_to_facility($1, $2)`, [g.staffId, annex]))).rejects.toThrow(/one facility at a time/);
  });
});

describe("badge sign-in does not skip the access rules", () => {
  it("a badge names the guest, but the PIN stage still applies their access period", async () => {
    await mgr(OWNER(), (q) => q(`select public.set_badge_signin($1, true)`, [A().facilityId]));
    const g = await register({ cats: ["phone"] });
    await mgr(OWNER(), (q) => q(`select public.register_staff_badge($1, $2)`, [g.staffId, hashBadge(PEPPER, A().orgId, "ABC123456")]));
    const r = await svc((q) => q(`select public.resolve_badge($1, $2, 'src:t', null) as r`, [A().facilityId, hashBadge(PEPPER, A().orgId, "ABC123456")]));
    expect((r[0]!.r as { employee_ref: string }).employee_ref).toBe(g.ref.toLowerCase());
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    await ret(g, phone1.qr);
    await revoke(g.staffId);
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: false, code: "access_ended" });
    await mgr(OWNER(), (q) => q(`select public.set_badge_signin($1, false)`, [A().facilityId]));
  });
});

describe("extending, revoking and setup codes", () => {
  it("extend moves the end later, never earlier, within 90 days, and is audited", async () => {
    const g = await register({ expires: iso(8 * 60) });
    const later = iso(20 * 60);
    await mgr(FM, (q) => q(`select public.guest_extend($1, $2::timestamptz, 'Shift ran over')`, [g.staffId, later]));
    const p = (await db.query<{ expires_at: Date; extended_count: number }>(`select expires_at, extended_count from public.staff_access_periods where staff_id = $1`, [g.staffId])).rows[0]!;
    expect(new Date(p.expires_at).getTime()).toBeGreaterThan(Date.now() + 19 * 3_600_000);
    expect(p.extended_count).toBe(1);
    await expect(mgr(OWNER(), (q) => q(`select public.guest_extend($1, $2::timestamptz, null)`, [g.staffId, iso(60)]))).rejects.toThrow(/later end time/);
    await expect(mgr(OWNER(), (q) => q(`select public.guest_extend($1, $2::timestamptz, null)`, [g.staffId, iso(91 * 24 * 60)]))).rejects.toThrow(/90 days/);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.audit_log where action = 'guest_extended' and subject_id = $1`, [g.staffId])).rows[0]!.n).toBe(1);
  });

  it("can extend scheduled access, but not access that has ended: that needs a reauthorisation", async () => {
    const s = await register({ starts: iso(60), expires: iso(60 + 480), setPin: false });
    await expect(mgr(OWNER(), (q) => q(`select public.guest_extend($1, $2::timestamptz, null)`, [s.staffId, iso(60 + 600)]))).resolves.toBeTruthy();
    const e = await register({});
    await expire(e.staffId);
    await expect(mgr(OWNER(), (q) => q(`select public.guest_extend($1, $2::timestamptz, null)`, [e.staffId, iso(600)]))).rejects.toThrow(/Reauthorise/);
    const r = await register({});
    await revoke(r.staffId);
    await expect(mgr(OWNER(), (q) => q(`select public.guest_extend($1, $2::timestamptz, null)`, [r.staffId, iso(600)]))).rejects.toThrow(/Reauthorise/);
  });

  it("only authorised managers can extend or revoke, and revoking needs a reason", async () => {
    const g = await register({});
    for (const [name, user] of [["viewer", VIEWER], ["manager without grant", FM_OTHER], ["coordinator without grant", COORD_NONE], ["another organisation", f.b.userId]] as const) {
      await expect(mgr(user, (q) => q(`select public.guest_extend($1, $2::timestamptz, null)`, [g.staffId, iso(900)])), name).rejects.toThrow(/Not authorised/);
      await expect(revoke(g.staffId, user), name).rejects.toThrow(/Not authorised/);
    }
    await expect(revoke(g.staffId, OWNER(), "x")).rejects.toThrow(/short reason/);
    await expect(revoke(f.a.staff[0]!.id)).rejects.toThrow(/permanent staff/);
    await expect(revoke(g.staffId, COORD)).resolves.toBeTruthy();   // a delegated coordinator may revoke
    await expect(revoke(g.staffId)).rejects.toThrow(/no current or scheduled access/);
  });

  it("changes to a guest's equipment apply to the very next request", async () => {
    const g = await register({ cats: ["phone"] });
    expect(await collect(g, radio.qr)).toMatchObject({ ok: false, code: "not_permitted" });
    await mgr(OWNER(), (q) => q(`select public.guest_set_equipment($1, '{phone,radio}', '{}')`, [g.staffId]));
    expect(await collect(g, radio.qr)).toMatchObject({ ok: true });
    await mgr(OWNER(), (q) => q(`select public.guest_set_equipment($1, '{phone}', '{}')`, [g.staffId]));
    expect(await ret(g, radio.qr)).toMatchObject({ ok: true });   // taking permission away never traps an item with them
    await expect(mgr(OWNER(), (q) => q(`select public.guest_set_equipment($1, '{}', '{}')`, [g.staffId]))).rejects.toThrow(/at least one/);
  });

  it("a manager can issue a new single-use setup code while access is current; not after it has ended", async () => {
    const g = await register({});
    const code = generateSetupCode();
    await mgr(COORD, (q) => q(`select public.guest_issue_setup_code($1, $2)`, [g.staffId, hashSetupCode(PEPPER, A().orgId, g.ref, code)]));
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: false, code: "invalid_pin" });   // the old PIN is cleared
    const fresh = { ...g, code, pin: String(++pinCounter) };
    expect((await setPin(fresh)).ok).toBe(true);
    expect(await collect(fresh, phone1.qr)).toMatchObject({ ok: true });
    await ret(fresh, phone1.qr);
    await expire(g.staffId);
    await expect(mgr(OWNER(), (q) => q(`select public.guest_issue_setup_code($1, $2)`, [g.staffId, hashSetupCode(PEPPER, A().orgId, g.ref, generateSetupCode())]))).rejects.toThrow(/Reauthorise/);
  });

  it("an unused setup code stops working when access is revoked or ends", async () => {
    const g = await register({ setPin: false });
    await revoke(g.staffId);
    expect((await setPin({ ref: g.ref, code: g.code, pin: String(++pinCounter) })).code).toBe("setup_invalid");
    const h = await register({ setPin: false });
    await expire(h.staffId);
    expect((await setPin({ ref: h.ref, code: h.code, pin: String(++pinCounter) })).code).toBe("setup_invalid");
  });
});

describe("returning agency staff", () => {
  it("finds an existing profile, within the facility for managers and organisation-wide for administrators", async () => {
    const g = await register({ name: "Priya Returning", agency: "Bright Agency", category: "agency" });
    const find = (user: string, facility: string, q: string) => mgr(user, async (query) => (await query(`select public.guest_search($1, $2) as r`, [facility, q]))[0]!.r as Row[]);
    expect((await find(OWNER(), A().facilityId, "priya")).map((r) => r.staff_id)).toContain(g.staffId);
    expect((await find(FM, A().facilityId, "bright")).map((r) => r.staff_id)).toContain(g.staffId);
    expect((await find(FM, A().facilityId, g.ref)).map((r) => r.staff_id)).toContain(g.staffId);
    expect(await find(OWNER(), A().facilityId, "p")).toEqual([]);                      // too short to be a search
    expect(await find(OWNER(), A().facilityId, "%")).toEqual([]);                      // wildcards are not wildcards
    expect((await find(OWNER(), A().facilityId, "priya%"))).toEqual([]);
    expect((await find(f.b.userId as string, A().facilityId, "priya").catch(() => "denied"))).toBe("denied");
    // a guest registered at the annexe is visible org-wide to the administrator, not to a manager of facility A only
    const annexGuest = await register({ facility: annex, name: "Priya Annexe", cats: ["phone"], setPin: false });
    expect((await find(ADMIN, A().facilityId, "priya annexe")).map((r) => r.staff_id)).toContain(annexGuest.staffId);
    expect((await find(FM, A().facilityId, "priya annexe")).map((r) => r.staff_id)).not.toContain(annexGuest.staffId);
  });

  it("another shift is a new explicit period on the same person: same ID, same PIN, same history", async () => {
    const g = await register({ name: "Casey Agency", cats: ["phone"] });
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    expect(await ret(g, phone1.qr)).toMatchObject({ ok: true });
    await expire(g.staffId);
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: false, code: "access_ended" });

    await mgr(OWNER(), (q) => q(`select public.guest_reauthorise($1, null, $2::timestamptz, $3::timestamptz, '12h', '{phone}', '{}', 'Another shift')`, [g.staffId, iso(0), iso(12 * 60)]));
    expect(await status(g.staffId)).toBe("active");
    expect(await collect(g, phone2.qr)).toMatchObject({ ok: true });                 // the same PIN still works
    expect(await ret(g, phone2.qr)).toMatchObject({ ok: true });

    expect((await db.query<{ n: number }>(`select count(*)::int n from public.staff where person_id = $1`, [g.personId])).rows[0]!.n).toBe(1);   // no duplicate identity
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.people where lower(employee_ref) = $1`, [g.ref.toLowerCase()])).rows[0]!.n).toBe(1);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.staff_access_periods where staff_id = $1`, [g.staffId])).rows[0]!.n).toBe(2);
    const history = (await mgr(OWNER(), (q) => q(`select public.guest_history($1) as r`, [g.staffId])))[0]!.r as { periods: unknown[]; activity: { type: string }[]; audit: { action: string }[] };
    expect(history.periods).toHaveLength(2);
    expect(history.activity.filter((a) => a.type === "collected")).toHaveLength(2);
    expect(history.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["guest_registered", "guest_reauthorised"]));
  });

  it("every new period must be authorised explicitly, with equipment, and not on top of current access", async () => {
    const g = await register({});
    await expect(mgr(OWNER(), (q) => q(`select public.guest_reauthorise($1, null, $2::timestamptz, $3::timestamptz, '8h', '{phone}', '{}', null)`, [g.staffId, iso(0), iso(480)]))).rejects.toThrow(/already has access/);
    await expire(g.staffId);
    await expect(mgr(OWNER(), (q) => q(`select public.guest_reauthorise($1, null, $2::timestamptz, $3::timestamptz, '8h', '{}', '{}', null)`, [g.staffId, iso(0), iso(480)]))).rejects.toThrow(/at least one equipment/);
    await expect(mgr(VIEWER, (q) => q(`select public.guest_reauthorise($1, null, $2::timestamptz, $3::timestamptz, '8h', '{phone}', '{}', null)`, [g.staffId, iso(0), iso(480)]))).rejects.toThrow(/Not authorised/);
    await expect(mgr(f.b.userId, (q) => q(`select public.guest_reauthorise($1, null, $2::timestamptz, $3::timestamptz, '8h', '{phone}', '{}', null)`, [g.staffId, iso(0), iso(480)]))).rejects.toThrow(/Not authorised/);
    await mgr(OWNER(), (q) => q(`select public.guest_reauthorise($1, null, $2::timestamptz, $3::timestamptz, '8h', '{radio}', '{}', null)`, [g.staffId, iso(0), iso(480)]));
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: false, code: "not_permitted" });   // the new period's equipment, not the old one's
    expect(await collect(g, radio.qr)).toMatchObject({ ok: true });
    await ret(g, radio.qr);
  });

  it("a deactivated person must be reactivated first, and revoked access can be reauthorised", async () => {
    const g = await register({});
    await revoke(g.staffId);
    await mgr(OWNER(), (q) => q(`select public.set_staff_active($1, false)`, [g.staffId]));
    await expect(mgr(OWNER(), (q) => q(`select public.guest_reauthorise($1, null, $2::timestamptz, $3::timestamptz, '8h', '{phone}', '{}', null)`, [g.staffId, iso(0), iso(480)]))).rejects.toThrow(/Reactivate/);
    await mgr(OWNER(), (q) => q(`select public.set_staff_active($1, true)`, [g.staffId]));
    await mgr(OWNER(), (q) => q(`select public.guest_reauthorise($1, null, $2::timestamptz, $3::timestamptz, '24h', '{phone}', '{}', 'Back again')`, [g.staffId, iso(0), iso(24 * 60)]));
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    await ret(g, phone1.qr);
  });

  it("can be authorised at another facility without a second identity", async () => {
    const g = await register({ cats: ["phone"] });
    await expire(g.staffId);
    const out = (await mgr(OWNER(), (q) => q(`select public.guest_reauthorise($1, $2, $3::timestamptz, $4::timestamptz, '8h', '{phone}', '{}', 'Covering the annexe') as r`, [g.staffId, annex, iso(0), iso(480)])))[0]!.r as { staff_id: string };
    expect(out.staff_id).not.toBe(g.staffId);
    expect((await db.query<{ n: number }>(`select count(distinct person_id)::int n from public.staff where id in ($1, $2)`, [g.staffId, out.staff_id])).rows[0]!.n).toBe(1);
    registerSignIn(annex, g.pin, A().orgId, g.ref);
    expect(await act(db, { action: "collect", pin: g.pin, ref: g.ref, facilityId: annex, qr: annexPhone.qr })).toMatchObject({ ok: true });
    expect(await act(db, { action: "return", pin: g.pin, ref: g.ref, facilityId: annex, qr: annexPhone.qr })).toMatchObject({ ok: true });
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: false, code: "access_ended" });   // the first facility is still ended
    await expect(mgr(FM, (q) => q(`select public.guest_reauthorise($1, $2, $3::timestamptz, $4::timestamptz, '8h', '{phone}', '{}', null)`, [g.staffId, annex, iso(0), iso(480)]))).rejects.toThrow(/Not authorised/);
  });
});

describe("making a guest permanent", () => {
  it("keeps the same person, ID and every past record, and ends the need for access periods", async () => {
    const g = await register({ category: "temporary", cats: ["phone"] });
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    expect(await ret(g, phone1.qr)).toMatchObject({ ok: true });
    await expire(g.staffId);
    expect(await collect(g, radio.qr)).toMatchObject({ ok: false });
    const before = (await db.query<{ n: number }>(`select count(*)::int n from public.asset_events where staff_id = $1`, [g.staffId])).rows[0]!.n;
    expect(before).toBeGreaterThan(0);

    await expect(mgr(FM_OTHER, (q) => q(`select public.guest_convert_permanent($1, 'Hired')`, [g.staffId]))).rejects.toThrow(/Not authorised/);
    await expect(mgr(OWNER(), (q) => q(`select public.guest_convert_permanent($1, 'x')`, [g.staffId]))).rejects.toThrow(/short reason/);
    await mgr(FM, (q) => q(`select public.guest_convert_permanent($1, 'Offered a permanent role')`, [g.staffId]));

    const s = (await db.query<Row>(`select id, person_id, category, agency_name, converted_at from public.staff where id = $1`, [g.staffId])).rows[0]!;
    expect(s).toMatchObject({ id: g.staffId, person_id: g.personId, category: "permanent" });
    expect(s.converted_at).toBeTruthy();
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.asset_events where staff_id = $1`, [g.staffId])).rows[0]!.n).toBe(before);
    expect(await collect(g, radio.qr)).toMatchObject({ ok: true });   // no period, no limits
    await ret(g, radio.qr);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.audit_log where action = 'guest_converted' and subject_id = $1`, [g.staffId])).rows[0]!.n).toBe(1);
    await expect(mgr(OWNER(), (q) => q(`select public.guest_convert_permanent($1, 'Again please')`, [g.staffId]))).rejects.toThrow(/already permanent/);
  });
});

describe("the manager dashboard", () => {
  it("lists active, scheduled, expired and revoked guests with expiry times and what each is holding", async () => {
    const act1 = await register({ name: "D Active", cats: ["phone"] });
    const sch = await register({ name: "D Scheduled", starts: iso(180), expires: iso(180 + 480), setPin: false });
    const exp = await register({ name: "D Expired", cats: ["phone"] });
    const rev = await register({ name: "D Revoked", cats: ["phone"] });
    expect(await collect(exp, phone1.qr)).toMatchObject({ ok: true });
    await expire(exp.staffId);
    await revoke(rev.staffId);
    const rows = (await mgr(COORD, (q) => q(`select public.list_guests($1) as r`, [A().facilityId])))[0]!.r as { name: string; status: string; holding: unknown[]; expires_at: string; authorised_by_email: string; employee_ref: string }[];
    const by = (n: string) => rows.find((r) => r.name === n)!;
    expect(by("D Active").status).toBe("active");
    expect(by("D Scheduled").status).toBe("scheduled");
    expect(by("D Expired")).toMatchObject({ status: "expired" });
    expect(by("D Expired").holding).toHaveLength(1);
    expect(by("D Revoked").status).toBe("revoked");
    expect(by("D Active").expires_at).toBeTruthy();
    expect(by("D Active").authorised_by_email).toContain("@");
    expect(by("D Active").employee_ref).toBe(act1.ref);
    expect(rows.map((r) => r.status)).toEqual([...rows.map((r) => r.status)].sort((a, b) => ["active", "scheduled", "expired", "revoked"].indexOf(a) - ["active", "scheduled", "expired", "revoked"].indexOf(b)));
    expect(sch.staffId).toBeTruthy();
    await mgr(OWNER(), (q) => q(`select public.manager_asset_action($1, 'force_return', 'cleanup')`, [phone1.id]));
  });

  it("is limited to authorised managers of that facility and never shows another organisation's guests", async () => {
    for (const [name, user, fac] of [["viewer", VIEWER, A().facilityId], ["manager without grant", FM_OTHER, A().facilityId], ["coordinator without grant", COORD_NONE, A().facilityId],
      ["other organisation, own facility id", f.b.userId, A().facilityId], ["owner, other organisation's facility", OWNER(), f.b.facilityId]] as const)
      await expect(mgr(user, (q) => q(`select public.list_guests($1)`, [fac])), name).rejects.toThrow(/Not authorised/);
    await expect(mgr(f.b.userId, (q) => q(`select public.guest_history($1)`, [A().staff[0]!.id]))).rejects.toThrow(/Not authorised/);
    const rowsB = (await mgr(f.b.userId, (q) => q(`select public.list_guests($1) as r`, [f.b.facilityId])))[0]!.r as unknown[];
    expect(rowsB).toEqual([]);
  });

  it("shows one guest's authorisations, equipment activity and audit trail without any names in the ledger", async () => {
    const g = await register({ name: "History Hannah", cats: ["phone"], reason: "Cover" });
    await collect(g, phone1.qr); await ret(g, phone1.qr);
    await mgr(OWNER(), (q) => q(`select public.guest_extend($1, $2::timestamptz, 'Ran over')`, [g.staffId, iso(900)]));
    const h = (await mgr(COORD, (q) => q(`select public.guest_history($1) as r`, [g.staffId])))[0]!.r as { staff: { name: string }; periods: { extended_count: number; reason: string }[]; activity: { type: string; asset_name: string }[]; audit: { action: string; by: string }[] };
    expect(h.staff.name).toBe("History Hannah");
    expect(h.periods[0]).toMatchObject({ extended_count: 1, reason: "Cover" });
    expect(h.activity.map((a) => a.type)).toEqual(["returned", "collected"]);
    expect(h.activity[0]!.asset_name).toBe("Guest Phone 1");
    expect(h.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["guest_registered", "guest_extended"]));
    const events = JSON.stringify((await db.query(`select * from public.asset_events where staff_id = $1`, [g.staffId])).rows);
    expect(events).not.toContain("History Hannah");
  });
});

describe("alerts when access ends while equipment is still out", () => {
  const outbox = async (kind = "guest_access_ended") =>
    (await db.query<{ email: string; payload: { items_held: number; revoked: boolean; guest_name: string } }>(
      `select recipient_email as email, payload from public.notification_outbox where kind = $1 order by recipient_email`, [kind])).rows;
  const sweep = () => svc((q) => q(`select public.sweep_alerts() as r`));

  it("queues one alert per responsible person, once, and never returns anything by itself", async () => {
    await db.query(`update public.facilities set alerts_enabled = true where id = $1`, [A().facilityId]);
    const g = await register({ name: "Alert Alex", cats: ["phone"] });
    expect(await collect(g, phone1.qr)).toMatchObject({ ok: true });
    expect((await sweep())[0]!.r).toMatchObject({ guest_access_ended: 0 });          // still active: nothing to say
    await expire(g.staffId);
    const first = (await sweep())[0]!.r as { guest_access_ended: number };
    expect(first.guest_access_ended).toBeGreaterThanOrEqual(2);
    const rows = (await outbox()).filter((r) => r.payload.guest_name === "Alert Alex");
    const emails = rows.map((r) => r.email);
    expect(emails).toContain("A@example.test");                 // the owner who authorised it
    expect(emails).toContain("gadmin@example.test");            // administrators
    expect(emails).toContain("gfm@example.test");               // the granted facility manager
    expect(emails).toContain("gcoord@example.test");            // the delegated coordinator
    expect(emails).not.toContain("gfmo@example.test");          // a manager without a grant
    expect(emails).not.toContain("gview@example.test");
    expect(rows[0]!.payload).toMatchObject({ items_held: 1, revoked: false });
    const n = (await outbox()).length;
    await sweep(); await sweep();
    expect((await outbox()).length).toBe(n);                     // never duplicated
    // nothing was auto-returned
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.custody where staff_id = $1 and returned_at is null`, [g.staffId])).rows[0]!.n).toBe(1);
    expect((await db.query<{ status: string }>(`select status from public.assets where id = $1`, [phone1.id])).rows[0]!.status).toBe("checked_out");
    await ret(g, phone1.qr);
  });

  it("alerts for revoked guests too, and not for guests who hold nothing", async () => {
    const before = (await outbox()).length;
    const g = await register({ name: "Revoked Robin", cats: ["phone"] });
    await collect(g, phone2.qr);
    await revoke(g.staffId, OWNER(), "Security concern");
    const empty = await register({ name: "Empty Emu", cats: ["phone"] });
    await expire(empty.staffId);
    await sweep();
    const rows = await outbox();
    expect(rows.length).toBeGreaterThan(before);
    expect(rows.some((r) => r.payload.guest_name === "Revoked Robin" && r.payload.revoked)).toBe(true);
    expect(rows.some((r) => r.payload.guest_name === "Empty Emu")).toBe(false);
    await ret(g, phone2.qr);
  });

  it("stays quiet when the facility has alerts switched off", async () => {
    await db.query(`update public.facilities set alerts_enabled = false where id = $1`, [A().facilityId]);
    const before = (await outbox()).length;
    const g = await register({ name: "Quiet Quinn", cats: ["phone"] });
    await collect(g, phone1.qr);
    await expire(g.staffId);
    await sweep();
    expect((await outbox()).length).toBe(before);
    await ret(g, phone1.qr);
    await db.query(`update public.facilities set alerts_enabled = true where id = $1`, [A().facilityId]);
  });
});

describe("existing workflows are unchanged for permanent staff", () => {
  it("QR and tablet collect/return still work and ignore guest rules", async () => {
    const s = A().staff[0]!;
    expect(await act(db, { action: "collect", pin: s.pin, facilityId: A().facilityId, qr: radio.qr })).toMatchObject({ ok: true });
    expect(await act(db, { action: "return", pin: s.pin, facilityId: A().facilityId, qr: radio.qr })).toMatchObject({ ok: true });
    const k = await act(db, { action: "lookup", pin: s.pin, facilityId: A().facilityId, kioskId: kiosk });
    expect(k).toMatchObject({ ok: true, return_only: false });
    expect((k.available as unknown[]).length).toBeGreaterThanOrEqual(4);   // every available item, unrestricted
    expect(await act(db, { action: "collect", pin: s.pin, facilityId: A().facilityId, assetId: key.id, kioskId: kiosk })).toMatchObject({ ok: true });
    expect(await act(db, { action: "return", pin: s.pin, facilityId: A().facilityId, assetId: key.id, kioskId: kiosk })).toMatchObject({ ok: true });
  });
});

describe("offboarding and export include guest data", () => {
  it("the export lists access periods and deleting the organisation removes them", async () => {
    const exp = (await svc((q) => q(`select public.export_organisation($1) as r`, [f.b.orgId])))[0]!.r as { staff_access_periods: unknown[] };
    expect(exp.staff_access_periods).toEqual([]);
    const expA = (await svc((q) => q(`select public.export_organisation($1) as r`, [A().orgId])))[0]!.r as { staff_access_periods: unknown[]; staff: Row[] };
    expect(expA.staff_access_periods.length).toBeGreaterThan(5);
    expect(JSON.stringify(expA)).not.toMatch(/pin_hash"\s*:\s*"[0-9a-f]{64}/);
    const out = (await svc((q) => q(`select public.delete_organisation($1, $2) as r`, [A().orgId, "Org A"])))[0]!.r as Row;
    expect(Number(out.staff_access_periods)).toBeGreaterThan(5);
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.staff_access_periods where org_id = $1`, [A().orgId])).rows[0]!.n).toBe(0);
  });
});
