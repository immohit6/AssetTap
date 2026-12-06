import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { PEPPER, act, addStaffWithPin, buildFixtures, createDb, makeKiosk, newKey, withRole, type Fixtures } from "./helpers";
import { hashBadge } from "@/lib/pin";

let db: PGlite;
let f: Fixtures;
let kiosk = "";
const FM = "dddddddd-0000-4000-8000-0000000000b2";       // facility_manager granted facility A only
const ADMIN = "dddddddd-0000-4000-8000-0000000000b1";    // org_admin
const badgeFor = (orgId: string, n: string) => hashBadge(PEPPER, orgId, n);
const A = () => f.a;

const mgr = <T>(user: string, fn: (q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>) =>
  withRole(db, "authenticated", user, (tx) => fn(async (sql, p) => (await tx.query(sql, p)).rows as Record<string, unknown>[]));
const resolve = (o: { facilityId?: string; badge: string; orgId?: string; source?: string; kiosk?: string | null }) =>
  withRole(db, "service_role", null, async (tx) =>
    (await tx.query<{ r: Record<string, unknown> }>(`select public.resolve_badge($1, $2, $3, $4::uuid) as r`,
      [o.facilityId ?? A().facilityId, badgeFor(o.orgId ?? A().orgId, o.badge), o.source ?? "src:t", o.kiosk ?? null])).rows[0]!.r);

beforeAll(async () => {
  db = await createDb();
  f = await buildFixtures(db);
  kiosk = await makeKiosk(db, f.a);
  for (const [k, id] of [["admin", ADMIN], ["fm", FM]] as const) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  await db.query(`insert into public.memberships (user_id, org_id, role) values ($1, $3, 'org_admin'), ($2, $3, 'facility_manager')`, [ADMIN, FM, f.a.orgId]);
  await db.query(`insert into public.facility_grants (user_id, org_id, facility_id) values ($1, $2, $3)`, [FM, f.a.orgId, f.a.facilityId]);
});
afterAll(async () => { await db.close(); });

const give = (staffId: string, badge: string, user = f.a.userId, org = f.a.orgId) =>
  mgr(user, (q) => q(`select public.register_staff_badge($1, $2)`, [staffId, badgeFor(org, badge)]));
const setSwitch = (on: boolean, user = f.a.userId, facility = f.a.facilityId) => mgr(user, (q) => q(`select public.set_badge_signin($1, $2)`, [facility, on]));

describe("the owner's switch", () => {
  it("is off by default and the sign-in screens are told so", async () => {
    const r = await db.query<{ badge_signin: boolean }>(`select badge_signin from public.facilities where id = $1`, [A().facilityId]);
    expect(r.rows[0]!.badge_signin).toBe(false);
    const info = await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: { badge_signin: boolean } }>(`select public.public_asset_info($1) as r`, [A().assets[0]!.qr])).rows[0]!.r);
    expect(info.badge_signin).toBe(false);
  });

  it("an owner or administrator can switch it on and off, and it is audited", async () => {
    await setSwitch(true);
    const info = await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: { badge_signin: boolean } }>(`select public.public_asset_info($1) as r`, [A().assets[0]!.qr])).rows[0]!.r);
    expect(info.badge_signin).toBe(true);
    const k = await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: { badge_signin: boolean } }>(`select public.kiosk_by_device($1) as r`, ["0".repeat(63) + "d"])).rows[0]!.r);
    expect(k.badge_signin).toBe(true);
    await setSwitch(false, ADMIN);
    const log = await db.query<{ detail: string }>(`select detail from public.audit_log where action = 'badge_signin_changed' order by created_at`);
    expect(log.rows.map((r) => r.detail)).toEqual(["on", "off"]);
  });

  it("a facility manager, another organisation, and the public cannot change it", async () => {
    await expect(setSwitch(true, FM)).rejects.toThrow(/Not authorised/);
    await expect(setSwitch(true, f.b.userId)).rejects.toThrow(/Not authorised/);
    for (const role of ["anon", "service_role"] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.set_badge_signin(uuid,boolean)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(false);
    }
    const on = await db.query<{ badge_signin: boolean }>(`select badge_signin from public.facilities where id = $1`, [A().facilityId]);
    expect(on.rows[0]!.badge_signin).toBe(false);
  });
});

describe("registering a badge", () => {
  it("stores only a hash, never the number, and managers cannot read it", async () => {
    const p = A().staff[0]!;
    await give(p.id, "04A1B2C3D4E5F6");
    const raw = await db.query<{ badge_hash: string }>(`select badge_hash from public.people where id = (select person_id from public.staff where id = $1)`, [p.id]);
    expect(raw.rows[0]!.badge_hash).toBe(badgeFor(A().orgId, "04a1:b2c3-d4e5 f6"));   // case, colons, dashes and spaces do not matter
    expect(raw.rows[0]!.badge_hash).not.toContain("04A1");
    await expect(mgr(f.a.userId, (q) => q(`select badge_hash from public.people`))).rejects.toThrow(/permission denied/i);
    const seen = await mgr(f.a.userId, (q) => q(`select badge_set_at from public.people where id = (select person_id from public.staff where id = '${p.id}')`));
    expect(seen[0]!.badge_set_at).not.toBeNull();
  });

  it("two people cannot share a badge, but the same card in another organisation is fine", async () => {
    const [p0, p1] = A().staff;
    await expect(give(p1!.id, "04A1B2C3D4E5F6")).rejects.toThrow(/already registered to someone else/);
    const other = f.b.staff[0]!;
    await give(other.id, "04A1B2C3D4E5F6", f.b.userId, f.b.orgId);
    expect(badgeFor(A().orgId, "04A1B2C3D4E5F6")).not.toBe(badgeFor(f.b.orgId, "04A1B2C3D4E5F6"));
    await give(p0!.id, "AABBCCDD");                       // replacing a person's own badge is allowed
    await give(p1!.id, "04A1B2C3D4E5F6");                 // and the old number is free again
  });

  it("needs staff-management rights at that facility, an active person and a well-formed hash", async () => {
    const p = A().staff[2]!;
    await give(p.id, "11223344", FM);                     // facility manager with a grant can
    await expect(give(p.id, "11223344", f.b.userId, f.b.orgId)).rejects.toThrow(/Not authorised/);
    await expect(mgr(f.a.userId, (q) => q(`select public.register_staff_badge($1, 'nothex')`, [p.id]))).rejects.toThrow(/Invalid badge/);
    const off = await addStaffWithPin(db, f.a.userId, A(), "Off Duty", "off-duty-1", "718293");
    await mgr(f.a.userId, (q) => q(`select public.set_staff_active($1, false)`, [off.id]));
    await expect(give(off.id, "55667788")).rejects.toThrow(/Switch this person back on/);
  });

  it("removing a badge works at once, is audited, and is refused when there is none", async () => {
    const p = A().staff[1]!;
    await mgr(f.a.userId, (q) => q(`select public.remove_staff_badge($1)`, [p.id]));
    await expect(mgr(f.a.userId, (q) => q(`select public.remove_staff_badge($1)`, [p.id]))).rejects.toThrow(/has no badge/);
    const log = await db.query<{ action: string }>(`select action from public.audit_log where subject_id = $1 and action like 'badge_%'`, [p.id]);
    expect(log.rows.map((r) => r.action)).toContain("badge_removed");
    expect(log.rows.map((r) => r.action)).toContain("badge_registered");
  });
});

describe("signing in with a badge (the PIN is still required)", () => {
  let who: (typeof f.a.staff)[number];
  beforeAll(async () => {
    who = A().staff[0]!;   // holds badge AABBCCDD (set above), active PIN
    await setSwitch(true);
  });

  it("a registered badge resolves to the Employee ID, and then the normal PIN check decides", async () => {
    const r = await resolve({ badge: "aa:bb:cc:dd", source: "kiosk-ish" });
    expect(r).toEqual({ ok: true, employee_ref: who.ref.toLowerCase() });
    expect(await act(db, { pin: who.pin, ref: who.ref, facilityId: A().facilityId, qr: A().assets[0]!.qr, source: "src:badge-ok" })).toMatchObject({ ok: true });
    expect(await act(db, { pin: "999000", ref: who.ref, facilityId: A().facilityId, qr: A().assets[0]!.qr, source: "src:badge-bad" })).toMatchObject({ ok: false, code: "invalid_pin" });
  });

  it("a badge on its own gets nothing: a wrong PIN with a good badge counts toward the same lock as typing the ID", async () => {
    for (let i = 0; i < 5; i++) await act(db, { pin: "000111", ref: who.ref, facilityId: A().facilityId, qr: A().assets[0]!.qr, source: "src:lock" });
    expect(await act(db, { pin: who.pin, ref: who.ref, facilityId: A().facilityId, qr: A().assets[0]!.qr, source: "src:lock" })).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("every failure looks identical: unknown badge, switch off, deactivated person, person without a PIN, another facility's badge", async () => {
    const unknown = await resolve({ badge: "DEADBEEF", source: "src:uniform" });
    const deact = await addStaffWithPin(db, f.a.userId, A(), "Gone Away", "gone-away-1", "314159");
    await give(deact.id, "99887766");
    await mgr(f.a.userId, (q) => q(`select public.set_staff_active($1, false)`, [deact.id]));
    const deactivated = await resolve({ badge: "99887766", source: "src:uniform" });
    const pending = await withRole(db, "authenticated", f.a.userId, async (tx) => (await tx.query<{ id: string }>(`select public.create_staff($1, 'Pending', 'pending-9', $2) as id`, [A().facilityId, "a".repeat(64)])).rows[0]!.id);
    await give(pending, "44332211");
    const notSetUp = await resolve({ badge: "44332211", source: "src:uniform" });
    await setSwitch(false);
    const off = await resolve({ badge: "AABBCCDD", source: "src:uniform" });
    await setSwitch(true);
    for (const r of [unknown, deactivated, notSetUp, off]) expect(r).toEqual(unknown);
    expect(unknown).toMatchObject({ ok: false, code: "invalid_pin" });
  });

  it("a badge from another organisation never resolves here", async () => {
    expect(await resolve({ badge: "04A1B2C3D4E5F6", source: "src:cross" , orgId: f.b.orgId })).toMatchObject({ ok: false });
  });

  it("guessing badge numbers from one place is blocked, like guessing PINs, and shows in the facility's wrong-attempt count", async () => {
    let last: Record<string, unknown> = {};
    for (let i = 0; i < 21; i++) last = await resolve({ badge: `1000${String(i).padStart(4, "0")}`, source: "src:guesser" });
    expect(last).toMatchObject({ ok: false, code: "rate_limited" });
    expect(await resolve({ badge: "AABBCCDD", source: "src:other-place" })).toMatchObject({ ok: true });
    const seen = await mgr(f.a.userId, (q) => q(`select public.facility_pin_status($1) as s`, [A().facilityId]));
    expect((seen[0]!.s as { failed_24h: number }).failed_24h).toBeGreaterThan(20);
  });

  it("works from a registered tablet, and refuses a tablet that belongs to another facility or has been switched off", async () => {
    expect(await resolve({ badge: "AABBCCDD", kiosk, source: "ignored" })).toMatchObject({ ok: true });
    expect(await resolve({ badge: "AABBCCDD", kiosk: "00000000-0000-4000-8000-000000000000", source: "x" })).toMatchObject({ ok: false, code: "kiosk_invalid" });
    await mgr(f.a.userId, (q) => q(`select public.revoke_kiosk($1)`, [kiosk]));
    expect(await resolve({ badge: "AABBCCDD", kiosk, source: "x" })).toMatchObject({ ok: false, code: "kiosk_invalid" });
  });

  it("only the server (service_role) can resolve a badge", async () => {
    for (const [role, ok] of [["anon", false], ["authenticated", false], ["service_role", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.resolve_badge(uuid,text,text,uuid)', 'execute') as ok`, [role]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });
});

describe("badges and privacy", () => {
  it("a lost card is switched off immediately: the badge stops resolving the moment it is removed", async () => {
    const p = A().staff[2]!;     // holds 11223344 (registered by the facility manager)
    expect(await resolve({ badge: "11223344", source: "src:lost-1" })).toMatchObject({ ok: true });
    await mgr(f.a.userId, (q) => q(`select public.remove_staff_badge($1)`, [p.id]));
    expect(await resolve({ badge: "11223344", source: "src:lost-2" })).toMatchObject({ ok: false });
  });

  it("removing a person's details removes their badge too", async () => {
    const x = await addStaffWithPin(db, f.a.userId, A(), "Leaver", "leaver-1", "246813");
    await give(x.id, "13572468");
    await mgr(f.a.userId, (q) => q(`select public.set_staff_active($1, false)`, [x.id]));
    await mgr(f.a.userId, (q) => q(`select public.anonymise_staff($1)`, [x.id]));
    const r = await db.query<{ badge_hash: string | null; badge_set_at: string | null }>(`select badge_hash, badge_set_at from public.people where id = (select person_id from public.staff where id = $1)`, [x.id]);
    expect(r.rows[0]).toEqual({ badge_hash: null, badge_set_at: null });
    await give(A().staff[1]!.id, "13572468");              // the number is free to be used again
  });

  it("the organisation export never contains a badge hash", async () => {
    const out = await withRole(db, "service_role", null, async (tx) => (await tx.query<{ e: { people: Record<string, unknown>[] } }>(`select public.export_organisation($1) as e`, [A().orgId])).rows[0]!.e);
    expect(out.people.length).toBeGreaterThan(0);
    for (const p of out.people) { expect(p).not.toHaveProperty("badge_hash"); expect(p).not.toHaveProperty("pin_hash"); }
    expect(JSON.stringify(out)).not.toContain(badgeFor(A().orgId, "AABBCCDD"));
  });

  it("an idempotent retry is unaffected by badge sign-in", async () => {
    const who = A().staff[0]!;
    const key = newKey();
    const one = await act(db, { action: "collect", pin: who.pin, ref: who.ref, facilityId: A().facilityId, qr: A().assets[2]!.qr, key, source: "src:retry-a" });
    const two = await act(db, { action: "collect", pin: who.pin, ref: who.ref, facilityId: A().facilityId, qr: A().assets[2]!.qr, key, source: "src:retry-b" });
    expect(one.ok).toBe(true);
    expect(two).toEqual(one);
  });
});
