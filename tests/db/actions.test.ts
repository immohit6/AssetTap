import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { act, buildFixtures, createDb, makeKiosk, newKey, withRole, type Fixtures, type Org } from "./helpers";

let db: PGlite;
let f: Fixtures;
let a: Org;

beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

// Each test gets a clean slate of assets: everything available, no rate-limit history.
beforeEach(async () => {
  await db.exec(`delete from public.pin_attempts`);
  await db.exec(`update public.custody set returned_at = now() where returned_at is null`);
  await db.exec(`update public.assets set status = 'available'`);
  await db.exec(`update public.staff set active = true`);
  baseline = await rawCounts();
});

const alex = () => a.staff[0]!;
const sam = () => a.staff[1]!;
const phone = () => a.assets[0]!;
const radio = () => a.assets[1]!;

const collect = (who: Org["staff"][number], asset: Org["assets"][number], extra: Partial<Parameters<typeof act>[1]> = {}) =>
  act(db, { action: "collect", pin: who.pin, facilityId: a.facilityId, qr: asset.qr, ...extra });
const status = async (id: string) =>
  (await db.query<{ status: string }>(`select status from public.assets where id = $1`, [id])).rows[0]!.status;
const openCustody = async (id: string) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from public.custody where asset_id = $1 and returned_at is null`, [id])).rows[0]!.n;
// The ledger is append-only, so tests count events relative to a baseline taken before each test.
let baseline = new Map<string, number>();
const rawCounts = async () => new Map((await db.query<{ type: string; n: number }>(
  `select type, count(*)::int as n from public.asset_events group by type`)).rows.map((r) => [r.type, r.n]));
const eventCount = async (type: string) => ((await rawCounts()).get(type) ?? 0) - (baseline.get(type) ?? 0);

describe("basic flow", () => {
  it("collect then return updates status, custody and history", async () => {
    const c = await collect(alex(), phone());
    expect(c).toMatchObject({ ok: true, action: "collect", asset: { name: "Phone A" }, facility_name: "Facility A" });
    expect(await status(phone().id)).toBe("checked_out");
    expect(await openCustody(phone().id)).toBe(1);
    const r = await act(db, { action: "return", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr });
    expect(r.ok).toBe(true);
    expect(await status(phone().id)).toBe("available");
    expect(await openCustody(phone().id)).toBe(0);
    const ev = await db.query<{ type: string; staff_id: string }>(
      `select type, staff_id from public.asset_events where asset_id = $1 and type in ('collected','returned') order by created_at, type desc`, [phone().id]);
    expect(ev.rows.map((x) => x.type).sort()).toEqual(["collected", "returned"]);
    expect(ev.rows.every((x) => x.staff_id === alex().id)).toBe(true);
  });

  it("phone lookup never names another holder and reports state relative to the PIN owner", async () => {
    await collect(alex(), phone());
    const other = await act(db, { pin: sam().pin, facilityId: a.facilityId, qr: phone().qr });
    expect(other).toMatchObject({ ok: true, state: "held_by_other" });
    expect(JSON.stringify(other)).not.toContain(alex().name);
    const mine = await act(db, { pin: alex().pin, facilityId: a.facilityId, qr: phone().qr });
    expect(mine).toMatchObject({ ok: true, state: "held_by_you", staff_name: alex().name });
    const free = await act(db, { pin: sam().pin, facilityId: a.facilityId, qr: radio().qr });
    expect(free).toMatchObject({ ok: true, state: "available" });
  });

  it("a deactivated person's PIN stops working with the same generic error", async () => {
    await db.query(`update public.staff set active = false where id = $1`, [sam().id]);
    const dead = await act(db, { pin: sam().pin, facilityId: a.facilityId, qr: phone().qr });
    const unknown = await act(db, { pin: sam().pin, ref: "no-such-id", facilityId: a.facilityId, qr: phone().qr });
    expect(dead).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(dead).toEqual(unknown);
  });

  it("a PIN from another facility does not work here, even with a valid-looking hash", async () => {
    // Org B's person and PIN, presented at Org A's label
    const r = await act(db, { pin: f.b.staff[0]!.pin, ref: f.b.staff[0]!.ref, facilityId: a.facilityId, qr: phone().qr });
    expect(r).toMatchObject({ ok: false, code: "invalid_pin" });
  });
});

describe("3. concurrent collects", () => {
  it("two simultaneous collects of the same asset: exactly one winner, loser gets a clear message", async () => {
    const [r1, r2] = await Promise.all([collect(alex(), phone()), collect(sam(), phone())]);
    const results = [r1, r2];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const loser = results.find((r) => !r.ok)!;
    expect(loser).toMatchObject({ code: "already_collected", message: "Someone else has already collected this item." });
    expect(await openCustody(phone().id)).toBe(1);
    expect(await eventCount("collected")).toBe(1);
  });

  it("many racing collects still leave one winner", async () => {
    const racers = [alex(), sam(), a.staff[2]!, alex(), sam(), a.staff[2]!];
    const out = await Promise.all(racers.map((s) => collect(s, radio())));
    expect(out.filter((r) => r.ok)).toHaveLength(1);
    expect(await openCustody(radio().id)).toBe(1);
  });

  it("the partial unique index is the last line of defence even if the function were bypassed", async () => {
    await collect(alex(), phone());
    await expect(db.query(
      `insert into public.custody (org_id, facility_id, asset_id, staff_id) values ($1, $2, $3, $4)`,
      [a.orgId, a.facilityId, phone().id, sam().id])).rejects.toThrow(/custody_one_open_per_asset/);
  });
});

describe("4. idempotency", () => {
  it("the same key sent twice gives one event and the identical response", async () => {
    const key = newKey();
    const first = await collect(alex(), phone(), { key });
    const second = await collect(alex(), phone(), { key });
    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    expect(await eventCount("collected")).toBe(1);
    expect(await openCustody(phone().id)).toBe(1);
  });

  it("a retried return replays instead of failing with 'not holder'", async () => {
    await collect(alex(), phone());
    const key = newKey();
    const first = await act(db, { action: "return", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, key });
    const retry = await act(db, { action: "return", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, key });
    expect(retry).toEqual(first);
    expect(await eventCount("returned")).toBe(1);
  });

  it("concurrent duplicates of one request still write a single event", async () => {
    const key = newKey();
    const [x, y] = await Promise.all([collect(alex(), phone(), { key }), collect(alex(), phone(), { key })]);
    expect(x).toEqual(y);
    expect(x.ok).toBe(true);
    expect(await eventCount("collected")).toBe(1);
  });

  it("a key cannot be reused by a different person", async () => {
    const key = newKey();
    await collect(alex(), phone(), { key });
    const stolen = await collect(sam(), phone(), { key });
    expect(stolen).toMatchObject({ ok: false, code: "idempotency_conflict" });
  });

  it("failed attempts are not cached: the same key can succeed after the problem is fixed", async () => {
    const key = newKey();
    await collect(alex(), phone());
    const lost = await collect(sam(), phone(), { key });
    expect(lost.ok).toBe(false);
    await act(db, { action: "return", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr });
    const won = await collect(sam(), phone(), { key });
    expect(won.ok).toBe(true);
  });

  it("action requests without a usable idempotency key are rejected", async () => {
    const r = await collect(alex(), phone(), { key: "short" });
    expect(r).toMatchObject({ ok: false, code: "bad_request" });
    expect(await status(phone().id)).toBe("available");
  });
});

describe("5. return by someone who does not hold the asset", () => {
  it("is rejected and changes nothing", async () => {
    await collect(alex(), phone());
    const r = await act(db, { action: "return", pin: sam().pin, facilityId: a.facilityId, qr: phone().qr });
    expect(r).toMatchObject({ ok: false, code: "not_holder" });
    expect(await status(phone().id)).toBe("checked_out");
    expect(await openCustody(phone().id)).toBe(1);
    expect(await eventCount("returned")).toBe(0);
  });

  it("returning an item that is already available is rejected", async () => {
    const r = await act(db, { action: "return", pin: sam().pin, facilityId: a.facilityId, qr: phone().qr });
    expect(r).toMatchObject({ ok: false, code: "not_holder" });
  });

  it("collecting what you already hold says so", async () => {
    await collect(alex(), phone());
    expect(await collect(alex(), phone())).toMatchObject({ ok: false, code: "already_yours" });
  });
});

describe("6. faulty assets", () => {
  it("cannot be collected until a manager resolves the fault", async () => {
    const rep = await act(db, { action: "report_fault", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, note: "Screen cracked" });
    expect(rep.ok).toBe(true);
    expect(await status(phone().id)).toBe("faulty");
    expect(await collect(sam(), phone())).toMatchObject({ ok: false, code: "faulty" });
    expect(await openCustody(phone().id)).toBe(0);

    await withRole(db, "authenticated", a.userId, (tx) =>
      tx.query(`select public.manager_asset_action($1, 'resolve_fault', 'Replaced screen')`, [phone().id]));
    expect(await status(phone().id)).toBe("available");
    expect(await collect(sam(), phone())).toMatchObject({ ok: true });
  });

  it("the fault note is stored on the event", async () => {
    await act(db, { action: "report_fault", pin: alex().pin, facilityId: a.facilityId, qr: radio().qr, note: "No audio" });
    const r = await db.query<{ note: string }>(`select note from public.asset_events where type = 'fault_reported' and asset_id = $1`, [radio().id]);
    expect(r.rows[0]!.note).toBe("No audio");
  });

  it("the holder reporting a fault brings the item back in as faulty", async () => {
    await collect(alex(), phone());
    const r = await act(db, { action: "report_fault", pin: alex().pin, facilityId: a.facilityId, qr: phone().qr });
    expect(r.ok).toBe(true);
    expect(await status(phone().id)).toBe("faulty");
    expect(await openCustody(phone().id)).toBe(0);
  });

  it("someone else cannot report a fault on an item another person holds, and cannot double-report", async () => {
    await collect(alex(), phone());
    expect(await act(db, { action: "report_fault", pin: sam().pin, facilityId: a.facilityId, qr: phone().qr }))
      .toMatchObject({ ok: false, code: "checked_out_other" });
    await act(db, { action: "report_fault", pin: sam().pin, facilityId: a.facilityId, qr: radio().qr });
    expect(await act(db, { action: "report_fault", pin: alex().pin, facilityId: a.facilityId, qr: radio().qr }))
      .toMatchObject({ ok: false, code: "already_faulty" });
  });

  it("resolve_fault only works on faulty items", async () => {
    await expect(withRole(db, "authenticated", a.userId, (tx) =>
      tx.query(`select public.manager_asset_action($1, 'resolve_fault')`, [phone().id]))).rejects.toThrow(/not marked faulty/);
  });
});

describe("7. rate limiting", () => {
  const wrong = (n: number, ref: string, source: string, extra: Partial<Parameters<typeof act>[1]> = {}) =>
    Promise.all(Array.from({ length: n }, (_, i) => act(db, { pin: `00000${i % 10}`, ref, facilityId: a.facilityId, qr: phone().qr, source, ...extra })));
  const wrongSeq = async (n: number, ref: string, source: (i: number) => string) => {
    for (let i = 0; i < n; i++) await act(db, { pin: `00000${i % 10}`, ref, facilityId: a.facilityId, qr: phone().qr, source: source(i) });
  };

  it("the 6th bad PIN for one ID from one source is rate limited, even when the PIN is correct", async () => {
    for (let i = 0; i < 5; i++) {
      expect(await act(db, { pin: `00000${i}`, ref: alex().ref, facilityId: a.facilityId, qr: phone().qr, source: "src:attacker" })).toMatchObject({ ok: false, code: "invalid_pin" });
    }
    expect(await collect(alex(), phone(), { source: "src:attacker" })).toMatchObject({ ok: false, code: "rate_limited" });
    expect(await status(phone().id)).toBe("available");
    expect((await collect(alex(), phone(), { source: "src:someone-else" })).ok).toBe(true);   // another source is unaffected
  });

  it("guessing at one person does not stop colleagues from the same source (typos at handover)", async () => {
    await wrong(5, alex().ref, "src:shared-wifi");
    expect((await collect(sam(), phone(), { source: "src:shared-wifi" })).ok).toBe(true);
  });

  it("the error for a wrong PIN is identical for a real ID and an unknown ID (no way to test which IDs exist)", async () => {
    const real = await act(db, { pin: "000001", ref: alex().ref, facilityId: a.facilityId, qr: phone().qr, source: "s1" });
    const ghost = await act(db, { pin: "000001", ref: "nobody-here", facilityId: a.facilityId, qr: phone().qr, source: "s2" });
    expect(real).toEqual(ghost);
  });

  it("the unknown-ID path is rate limited the same way, so it is no oracle either", async () => {
    await wrongSeq(5, "nobody-here", () => "src:probe");
    expect(await act(db, { pin: "000001", ref: "nobody-here", facilityId: a.facilityId, qr: phone().qr, source: "src:probe" })).toMatchObject({ code: "rate_limited" });
  });

  it("the limit lifts once the window has passed", async () => {
    await wrong(5, alex().ref, "src:slow");
    expect(await collect(alex(), phone(), { source: "src:slow" })).toMatchObject({ code: "rate_limited" });
    await db.exec(`update public.pin_attempts set created_at = now() - interval '16 minutes'`);
    expect((await collect(alex(), phone(), { source: "src:slow" })).ok).toBe(true);
  });

  it("there is no facility-wide lock: a flood from many sources does not stop anyone", async () => {
    await db.query(
      `insert into public.pin_attempts (facility_id, source_key, success, subject)
       select $1, 'src:botnet-' || g, false, 'victim-' || g from generate_series(1, 200) g`, [a.facilityId]);
    expect((await collect(alex(), phone(), { source: "src:innocent" })).ok).toBe(true);
  });

  it("one source that tries many IDs is blocked after 20 failures, and only that source", async () => {
    for (let i = 0; i < 20; i++) await act(db, { pin: "000001", ref: `ghost-${i}`, facilityId: a.facilityId, qr: phone().qr, source: "src:stuffer" });
    expect(await collect(alex(), phone(), { source: "src:stuffer" })).toMatchObject({ ok: false, code: "rate_limited" });
    expect((await collect(alex(), phone(), { source: "src:other" })).ok).toBe(true);
  });

  it("guessing at one person from many public sources blocks that person on labels only, never on a tablet", async () => {
    const k = await makeKiosk(db, a, "5");
    await wrongSeq(15, alex().ref, (i) => `src:spread-${i}`);       // 1 failure per source, 15 in total
    expect(await collect(alex(), phone(), { source: "src:fresh" })).toMatchObject({ ok: false, code: "rate_limited" });
    expect((await collect(sam(), phone(), { source: "src:fresh" })).ok).toBe(true);           // colleagues unaffected
    expect((await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: k })).ok).toBe(true);   // tablet unaffected
  });

  it("a manager can unlock one person, which is audited", async () => {
    await wrong(5, alex().ref, "src:locked");
    expect(await collect(alex(), phone(), { source: "src:locked" })).toMatchObject({ code: "rate_limited" });
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.unlock_staff($1)`, [alex().id]));
    expect((await collect(alex(), phone(), { source: "src:locked" })).ok).toBe(true);
    const log = await db.query<{ n: number }>(`select count(*)::int n from public.audit_log where action = 'staff_unlocked' and subject_id = $1`, [alex().id]);
    expect(log.rows[0]!.n).toBe(1);
  });

  it("successful sign-ins do not count against the limit", async () => {
    for (let i = 0; i < 8; i++) {
      expect((await act(db, { pin: alex().pin, facilityId: a.facilityId, qr: phone().qr, source: "src:busy" })).ok).toBe(true);
    }
  });
});

describe("public asset info (shown before any PIN)", () => {
  const info = async (token: string) => withRole(db, "service_role", null, async (tx) =>
    (await tx.query<{ r: Record<string, unknown> }>(`select public.public_asset_info($1) as r`, [token])).rows[0]!.r);

  it("exposes only the asset name and facility, never status or holder", async () => {
    await collect(alex(), phone());
    const r = await info(phone().qr);
    expect(Object.keys(r).sort()).toEqual(["asset_name", "badge_signin", "facility_id", "facility_name", "ok", "org_id", "timezone"]);
    expect(JSON.stringify(r)).not.toContain(alex().name);
    expect(r).toMatchObject({ ok: true, asset_name: "Phone A", facility_name: "Facility A" });
  });
  it("is not callable by managers or anonymous users", async () => {
    const sig = "public.public_asset_info(text)";
    for (const [role, ok] of [["anon", false], ["authenticated", false], ["service_role", true]] as const) {
      const r = await db.query<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, sig]);
      expect(r.rows[0]!.ok, role).toBe(ok);
    }
  });
  it("a rotated or unknown token says the label is no longer valid", async () => {
    expect(await info("q".repeat(32))).toMatchObject({ ok: false, code: "label_invalid" });
  });
});

describe("9. QR token rotation", () => {
  it("the old label stops working with 'label no longer valid'; the new one works", async () => {
    const oldToken = phone().qr;
    const rotated = await withRole(db, "authenticated", a.userId, async (tx) => {
      await tx.query(`select public.manager_asset_action($1, 'rotate_qr')`, [phone().id]);
      return (await tx.query<{ qr_token: string }>(`select qr_token from public.assets where id = $1`, [phone().id])).rows[0]!.qr_token;
    });
    expect(rotated).not.toBe(oldToken);
    const old = await collect(alex(), phone(), { qr: oldToken });
    expect(old).toMatchObject({ ok: false, code: "label_invalid" });
    expect(old.message).toMatch(/no longer valid/i);
    expect((await act(db, { pin: alex().pin, facilityId: a.facilityId, qr: oldToken })).code).toBe("label_invalid");
    expect((await collect(alex(), phone(), { qr: rotated })).ok).toBe(true);
    phone().qr = rotated;
  });

  it("tokens are URL-safe and carry at least 128 bits", async () => {
    const r = await db.query<{ qr_token: string }>(`select qr_token from public.assets`);
    for (const { qr_token } of r.rows) {
      expect(qr_token).toMatch(/^[A-Za-z0-9_-]{32}$/); // 32 base64url chars = 192 bits
    }
    expect(new Set(r.rows.map((x) => x.qr_token)).size).toBe(r.rows.length);
  });

  it("an unknown token looks the same as a rotated one", async () => {
    const r = await act(db, { pin: alex().pin, facilityId: a.facilityId, qr: "x".repeat(32) });
    expect(r).toMatchObject({ ok: false, code: "label_invalid" });
  });
});

describe("kiosk", () => {
  let kiosk: string;
  beforeAll(async () => { kiosk = await makeKiosk(db, a, "7"); });

  it("lookup lists what you hold and what is available; collect and return work by asset id", async () => {
    await collect(alex(), phone());
    const look = await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk });
    expect(look.ok).toBe(true);
    expect(look.held!.map((x) => x.id)).toEqual([phone().id]);
    expect(look.available!.map((x) => x.id)).not.toContain(phone().id);
    expect(look.available!.map((x) => x.id)).toContain(radio().id);

    const col = await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk, assetId: radio().id });
    expect(col).toMatchObject({ ok: true, action: "collect" });
    const ret = await act(db, { action: "return", pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk, assetId: phone().id });
    expect(ret.ok).toBe(true);
    // a collection made at the tablet records WHICH tablet (no ORDER BY reliance: row order is not guaranteed)
    const ev = await db.query<{ n: number }>(`select count(*)::int n from public.asset_events where asset_id = $1 and type = 'collected' and kiosk_id = $2`, [radio().id, kiosk]);
    expect(ev.rows[0]!.n).toBeGreaterThanOrEqual(1);
  });

  it("tablet failures are limited per person, ignore a client-supplied source, and never lock the tablet for others", async () => {
    for (let i = 0; i < 5; i++) {
      await act(db, { pin: `10000${i}`, ref: alex().ref, facilityId: a.facilityId, kioskId: kiosk, source: `spoof-${i}` });
    }
    expect(await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk, source: "fresh" }))
      .toMatchObject({ ok: false, code: "rate_limited" });
    expect((await act(db, { pin: sam().pin, facilityId: a.facilityId, kioskId: kiosk })).ok).toBe(true);   // the next person is fine
  });

  it("a kiosk cannot touch another facility's assets", async () => {
    const other = f.b.assets[0]!;
    const r = await act(db, { action: "collect", pin: alex().pin, facilityId: a.facilityId, kioskId: kiosk, assetId: other.id });
    expect(r).toMatchObject({ ok: false, code: "bad_request" });
  });

  it("revoking a kiosk stops it immediately", async () => {
    const k2 = await makeKiosk(db, a, "8");
    expect((await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: k2 })).ok).toBe(true);
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.revoke_kiosk($1)`, [k2]));
    expect(await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: k2 })).toMatchObject({ ok: false, code: "kiosk_invalid" });
  });

  it("enrolment links are one-time, expire, and are cleared on use; device tokens resolve only while active", async () => {
    const enrol = "1".repeat(63) + "a";
    const device = "2".repeat(63) + "b";
    const id = await withRole(db, "authenticated", a.userId, async (tx) =>
      (await tx.query<{ id: string }>(`select public.create_kiosk($1, 'Hall tablet', $2) as id`, [a.facilityId, enrol])).rows[0]!.id);
    // not enrolled yet: cannot be used
    expect(await act(db, { pin: alex().pin, facilityId: a.facilityId, kioskId: id })).toMatchObject({ code: "kiosk_invalid" });
    const svc = <T,>(sql: string, p: unknown[]) => withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: T }>(sql, p)).rows[0]!.r);
    expect(await svc<{ ok: boolean }>(`select public.enrol_kiosk($1, $2) as r`, [enrol, device])).toMatchObject({ ok: true, kiosk_id: id });
    expect(await svc<{ ok: boolean }>(`select public.enrol_kiosk($1, $2) as r`, [enrol, "3".repeat(64)])).toMatchObject({ ok: false, code: "enrol_invalid" });
    expect(await svc(`select public.kiosk_by_device($1) as r`, [device])).toMatchObject({ ok: true, kiosk_id: id, facility_name: "Facility A" });
    expect(await svc(`select public.kiosk_by_device($1) as r`, ["9".repeat(64)])).toMatchObject({ ok: false });
    const stored = await db.query<{ enrol_token_hash: string | null; token_hash: string }>(`select enrol_token_hash, token_hash from public.kiosks where id = $1`, [id]);
    expect(stored.rows[0]).toEqual({ enrol_token_hash: null, token_hash: device });

    // expiry
    const enrol2 = "4".repeat(63) + "a";
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.create_kiosk($1, 'Late', $2)`, [a.facilityId, enrol2]));
    await db.query(`update public.kiosks set enrol_expires_at = now() - interval '1 minute' where enrol_token_hash = $1`, [enrol2]);
    expect(await svc(`select public.enrol_kiosk($1, $2) as r`, [enrol2, "5".repeat(64)])).toMatchObject({ code: "enrol_invalid" });

    // revoke kills the device token
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.revoke_kiosk($1)`, [id]));
    expect(await svc(`select public.kiosk_by_device($1) as r`, [device])).toMatchObject({ ok: false, code: "kiosk_invalid" });
  });
});

describe("manager asset actions", () => {
  type Q = <R extends object = Record<string, unknown>>(sql: string, p?: unknown[]) => Promise<R[]>;
  const mgr = (fn: (q: Q) => Promise<void>) =>
    withRole(db, "authenticated", a.userId, async (tx) => fn((async (sql: string, p?: unknown[]) => (await tx.query(sql, p)).rows) as Q));

  it("retire closes open custody, blocks collecting, and is recorded", async () => {
    await collect(alex(), phone());
    await mgr(async (q) => { await q(`select public.manager_asset_action($1, 'retire')`, [phone().id]); });
    expect(await status(phone().id)).toBe("retired");
    expect(await openCustody(phone().id)).toBe(0);
    expect(await collect(sam(), phone())).toMatchObject({ ok: false, code: "retired" });
    const ev = await db.query<{ note: string }>(`select note from public.asset_events where type = 'retired' and asset_id = $1`, [phone().id]);
    expect(ev.rows[0]!.note).toBe("Retired while checked out");
    await expect(mgr(async (q) => { await q(`select public.manager_asset_action($1, 'rotate_qr')`, [phone().id]); })).rejects.toThrow(/Retired/);
  });

  it("force_return frees an item held by someone who left", async () => {
    await collect(sam(), radio());
    await db.query(`update public.staff set active = false where id = $1`, [sam().id]);
    await mgr(async (q) => { await q(`select public.manager_asset_action($1, 'force_return', 'Left the company')`, [radio().id]); });
    expect(await status(radio().id)).toBe("available");
    const ev = await db.query<{ staff_id: string; by: boolean }>(
      `select staff_id, actor_user_id is not null as by from public.asset_events where type = 'returned' and asset_id = $1`, [radio().id]);
    expect(ev.rows[0]).toEqual({ staff_id: sam().id, by: true });
  });

  it("create, edit and setup-code reissue are validated and audited; duplicate Employee IDs are refused", async () => {
    await mgr(async (q) => {
      const created = (await q<{ r: { id: string; short_code: string } }>(`select public.create_asset($1, ' New tablet ', ' Tablet ') as r`, [a.facilityId]))[0]!.r;
      expect(created.short_code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      await q(`select public.update_asset($1, 'Renamed tablet', 'Tablet')`, [created.id]);
      const row = (await q<{ name: string; category: string; status: string }>(`select name, category, status from public.assets where id = $1`, [created.id]))[0]!;
      expect(row).toEqual({ name: "Renamed tablet", category: "Tablet", status: "available" });
      const types = (await q<{ type: string }>(`select type from public.asset_events where asset_id = $1`, [created.id])).map((x) => x.type).sort();
      expect(types).toEqual(["created", "updated"]);
    });
    await expect(mgr(async (q) => {
      await q(`select public.create_staff($1, 'Dup', $2, $3)`, [a.facilityId, alex().ref.toUpperCase(), "e".repeat(64)]);
    })).rejects.toThrow(/duplicate key|unique/i);   // an Employee ID is unique per organisation, whatever the letter case
    // Issuing a setup code ends the old PIN immediately
    await mgr(async (q) => { await q(`select public.issue_setup_code($1, null, $2)`, [alex().id, "f".repeat(64)]); });
    expect(await collect(alex(), phone())).toMatchObject({ ok: false, code: "invalid_pin" });
    await db.query(`update public.people set pin_hash = $1, credential_state = 'active', setup_hash = null, setup_expires_at = null
                      where id = (select person_id from public.staff where id = $2)`, [alex().hash, alex().id]);
    expect((await collect(alex(), phone())).ok).toBe(true);
  });

  it("invalid input is rejected by the database", async () => {
    await expect(mgr(async (q) => { await q(`select public.create_staff($1, 'Bad', 'ok-ref', 'not-a-hash')`, [a.facilityId]); })).rejects.toThrow();
    await expect(withRole(db, "authenticated", "dddddddd-0000-4000-8000-00000000000d", async () => {})).resolves.toBeUndefined();
    await db.query(`insert into auth.users (id, email) values ('dddddddd-0000-4000-8000-00000000000d', 'd@example.test') on conflict do nothing`);
    await expect(withRole(db, "authenticated", "dddddddd-0000-4000-8000-00000000000d", (tx) =>
      tx.query(`select public.create_organization_with_facility('X', 'Y', 'Mars/Phobos', 12)`))).rejects.toThrow(/time zone/i);
  });
});
