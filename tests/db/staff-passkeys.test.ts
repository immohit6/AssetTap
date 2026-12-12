import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createHash, randomBytes } from "node:crypto";
import { PEPPER, U_B, act, addStaffWithPin, buildFixtures, createDb, randomHash, registerSignIn, withRole, type Fixtures, type Org } from "./helpers";
import { hashSetupCode, hashSignIn } from "@/lib/pin";
import { PASSKEY_REVOKED_LABEL, PASSKEY_REVOKED_REASONS } from "@/lib/staff-passkeys-labels";

let db: PGlite;
let f: Fixtures;
let a: Org;
let b: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; b = f.b; });
afterAll(async () => { await db.close(); });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const b64u = (n = 32) => randomBytes(n).toString("base64url");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Run SQL as the service role (what the Next.js server uses) and return the single `r` column. */
const svc = (sql: string, p: unknown[] = []): Promise<Json> =>
  withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: Json }>(sql, p)).rows[0]!.r);
/** Run SQL as a signed-in manager. */
const mgr = <T = Json>(userId: string, sql: string, p: unknown[] = []): Promise<T> =>
  withRole(db, "authenticated", userId, async (tx) => (await tx.query<{ r: T }>(sql, p)).rows[0]!.r);

let n = 0;
const nextSource = () => `src:pk-${++n}`;
interface Person { id: string; ref: string; pin: string; hash: string; personId: string; org: Org }
/** A fresh, active member of staff with a working PIN, so tests never share state. */
async function newPerson(org: Org = a): Promise<Person> {
  const ref = `pk-${org === a ? "a" : "b"}-${++n}`;
  const pin = String(700000 + n);
  const made = await addStaffWithPin(db, org.userId, org, `Passkey Person ${n}`, ref, pin);
  const personId = (await db.query<{ person_id: string }>(`select person_id from public.staff where id = $1`, [made.id])).rows[0]!.person_id;
  return { id: made.id, ref, pin, hash: made.hash, personId, org };
}

const begin = (p: Person, o: { qr?: string; source?: string; pinHash?: string; challenge?: string; handle?: string } = {}) =>
  svc(`select public.passkey_register_begin($1, $2, $3, $4, $5, $6) as r`,
    [o.qr ?? p.org.assets[0]!.qr, p.ref, o.pinHash ?? p.hash, o.source ?? nextSource(), o.challenge ?? b64u(), o.handle ?? b64u(16)]);
const take = (id: string, purpose: "register" | "sign_in", qr: string, source: string) =>
  svc(`select public.passkey_challenge_take($1, $2, $3, $4) as r`, [id, purpose, qr, source]);
const finish = (challengeId: string, o: { credentialId?: string; publicKey?: string; count?: number; label?: string | null; deviceType?: string } = {}) =>
  svc(`select public.passkey_register_finish($1, $2, $3, $4, $5::text[], $6, $7, $8) as r`,
    [challengeId, o.credentialId ?? b64u(), o.publicKey ?? b64u(77), o.count ?? 0, ["internal", "hybrid"], o.deviceType ?? "multiDevice", true,
      o.label === undefined ? "My phone" : o.label]);

/** The whole enrolment: PIN check, challenge, store the public credential. */
async function enrol(p: Person, o: { label?: string | null; credentialId?: string; qr?: string; handle?: string } = {}) {
  const source = nextSource();
  const qr = o.qr ?? p.org.assets[0]!.qr;
  const b0 = await begin(p, { qr, source, handle: o.handle });
  expect(b0).toMatchObject({ ok: true });
  expect(await take(b0.challenge_id, "register", qr, source)).toMatchObject({ ok: true });
  const credentialId = o.credentialId ?? b64u();
  const done = await finish(b0.challenge_id, { credentialId, label: o.label });
  expect(done).toMatchObject({ ok: true });
  return { credentialId, passkeyId: done.passkey.id as string, begin: b0 };
}

/** The whole sign-in: challenge, credential lookup, finish. Returns the session token the browser would hold. */
async function signIn(credentialId: string, o: { qr?: string; source?: string; count?: number; verified?: boolean; org?: Org } = {}) {
  const org = o.org ?? a;
  const qr = o.qr ?? org.assets[0]!.qr;
  const source = o.source ?? nextSource();
  const token = b64u();
  const s1 = await svc(`select public.passkey_signin_begin($1, $2, $3) as r`, [qr, source, b64u()]);
  if (!s1.ok) return { step: "begin", result: s1, token };
  const s2 = await svc(`select public.passkey_signin_credential($1, $2, $3, $4) as r`, [s1.challenge_id, qr, credentialId, source]);
  if (!s2.ok) return { step: "credential", result: s2, token };
  const s3 = await svc(`select public.passkey_signin_finish($1, $2, $3, $4, $5, $6) as r`,
    [s1.challenge_id, s2.passkey_id, o.count ?? 0, o.verified ?? true, sha256(token), source]);
  return { step: "finish", result: s3, token, challengeId: s1.challenge_id as string, passkeyId: s2.passkey_id as string };
}

const sessionAct = (token: string, o: { qr?: string; action?: string; key?: string; org?: Org } = {}) =>
  svc(`select public.passkey_perform_asset_action($1, $2, $3, $4, $5) as r`,
    [sha256(token), o.qr ?? (o.org ?? a).assets[0]!.qr, o.action ?? "lookup", o.key ?? `pk-key-${b64u(8)}`, nextSource()]);
const keyRow = async (id: string) => (await db.query<Json>(`select * from public.staff_passkeys where id = $1`, [id])).rows[0]!;
const events = async (personId: string) =>
  (await db.query<{ type: string }>(`select type from public.staff_passkey_events where person_id = $1 order by id`, [personId])).rows.map((r) => r.type);
const GENERIC = { ok: false, code: "passkey_failed" };

describe("registering a passkey", () => {
  it("needs the Employee ID and PIN, then stores only the public credential", async () => {
    const p = await newPerson();
    const e = await enrol(p, { label: "Sam's iPhone" });
    const row = await keyRow(e.passkeyId);
    expect(row).toMatchObject({ person_id: p.personId, org_id: a.orgId, label: "Sam's iPhone", revoked_at: null, created_facility_id: a.facilityId, sign_count: 0 });
    expect(row.credential_id).toBe(e.credentialId);
    // Nothing secret is stored: the table has no private-key, PIN or biometric column.
    const cols = (await db.query<{ column_name: string }>(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'staff_passkeys'`)).rows.map((r) => r.column_name);
    expect(cols.filter((c) => /private|secret|pin|biometric|fingerprint|face/.test(c))).toEqual([]);
    expect(await events(p.personId)).toEqual(["registered"]);
  });

  it("refuses a wrong PIN, an unknown Employee ID and someone else's PIN the same way, and creates no challenge", async () => {
    const p = await newPerson();
    const q = await newPerson();
    const before = (await db.query<{ n: number }>(`select count(*)::int n from public.staff_passkey_challenges`)).rows[0]!.n;
    const wrong = await begin(p, { pinHash: hashSignIn(PEPPER, a.orgId, p.ref, "000000") });
    const others = await begin(p, { pinHash: q.hash });
    const ghost = await svc(`select public.passkey_register_begin($1, 'no-such-person', $2, $3, $4, $5) as r`, [a.assets[0]!.qr, randomHash(), nextSource(), b64u(), b64u(16)]);
    for (const r of [wrong, others, ghost]) expect(r).toMatchObject({ ok: false, code: "invalid_pin" });
    const after = (await db.query<{ n: number }>(`select count(*)::int n from public.staff_passkey_challenges`)).rows[0]!.n;
    expect(after).toBe(before);
  });

  it("is never available through a passkey session (the function does not accept one)", async () => {
    const args = (await db.query<{ a: string }>(`select pg_get_function_arguments(oid) a from pg_proc where proname = 'passkey_register_begin'`)).rows[0]!.a;
    expect(args).not.toMatch(/session/i);
  });

  it("shares the PIN sign-in rate limit: repeated wrong PINs from one place are blocked, even with the right PIN after", async () => {
    const p = await newPerson();
    const source = nextSource();
    for (let i = 0; i < 5; i++) await begin(p, { source, pinHash: hashSignIn(PEPPER, a.orgId, p.ref, "000000") });
    expect(await begin(p, { source })).toMatchObject({ ok: false, code: "rate_limited" });
    // A different place is not blocked.
    expect(await begin(p, { source: nextSource() })).toMatchObject({ ok: true });
  });

  it("rejects malformed challenge or handle values", async () => {
    const p = await newPerson();
    expect(await begin(p, { challenge: "short" })).toMatchObject({ ok: false, code: "bad_request" });
    expect(await begin(p, { handle: "bad handle!" })).toMatchObject({ ok: false, code: "bad_request" });
  });

  it("allows at most 5 working passkeys per person, and a removed one frees a place", async () => {
    const p = await newPerson();
    const made = [];
    for (let i = 0; i < 5; i++) made.push(await enrol(p, { label: `Phone ${i}` }));
    expect(await begin(p)).toMatchObject({ ok: false, code: "too_many_passkeys" });
    const gone = await svc(`select public.passkey_revoke_own($1, $2, $3, null, $4, $5) as r`, [a.assets[0]!.qr, p.ref, p.hash, nextSource(), made[0]!.passkeyId]);
    expect(gone).toMatchObject({ ok: true, revoked: 1 });
    expect(await begin(p)).toMatchObject({ ok: true });
  });

  it("refuses a guest whose access has ended", async () => {
    const ref = "G-PKT7Z3";
    const code = "ABCD2345";
    const iso = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
    const r = await mgr<Json>(a.userId, `select public.guest_register($1, 'Agency Guest', 'agency', 'Acme Nursing', $2, $3, $4::timestamptz, $5::timestamptz, '8h', '{phone}'::text[], '{}'::uuid[], null) as r`,
      [a.facilityId, ref, hashSetupCode(PEPPER, a.orgId, ref, code), iso(0), iso(480)]);
    const pin = "615243";
    const done = await svc(`select public.complete_pin_setup($1, $2, $3, $4, 'src:setup') as r`,
      [a.facilityId, ref, hashSetupCode(PEPPER, a.orgId, ref, code), hashSignIn(PEPPER, a.orgId, ref, pin)]);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
    registerSignIn(a.facilityId, pin, a.orgId, ref);
    const guest: Person = { id: r.staff_id, ref, pin, hash: hashSignIn(PEPPER, a.orgId, ref, pin), personId: "", org: a };
    const phone = await mgr<Json>(a.userId, `select public.create_asset($1, 'Guest Phone (passkey test)', 'Phone') as r`, [a.facilityId]);
    const phoneQr = (await db.query<{ qr_token: string }>(`select qr_token from public.assets where id = $1`, [phone.id])).rows[0]!.qr_token;
    // A guest can only use what they are authorised for, so the gate refuses the fixture's "Test" label; the Phone label is fine.
    expect(await begin(guest)).toMatchObject({ ok: false, code: "not_permitted" });
    const first = await begin(guest, { qr: phoneQr });
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
    await db.exec(`set session_replication_role = replica;
      update public.staff_access_periods set starts_at = now() - interval '120 minutes', expires_at = now() - interval '1 minute' where staff_id = '${r.staff_id}' and revoked_at is null;
      set session_replication_role = origin;`);
    expect(await begin(guest, { qr: phoneQr })).toMatchObject({ ok: false, code: "access_ended" });
  });

  it("burns the challenge when it is taken: it cannot be used twice, or finished without being taken", async () => {
    const p = await newPerson();
    const source = nextSource();
    const qr = a.assets[0]!.qr;
    const b0 = await begin(p, { source });
    expect(await finish(b0.challenge_id)).toMatchObject({ ok: false, code: "challenge_invalid" });   // not taken yet
    expect(await take(b0.challenge_id, "register", qr, source)).toMatchObject({ ok: true });
    expect(await take(b0.challenge_id, "register", qr, source)).toMatchObject({ ok: false, code: "challenge_invalid" });
    expect(await finish(b0.challenge_id)).toMatchObject({ ok: true });
    expect(await finish(b0.challenge_id)).toMatchObject({ ok: false, code: "challenge_invalid" });  // finished once only
  });

  it("expires challenges after 2 minutes, and ties them to the label that was scanned", async () => {
    const p = await newPerson();
    const source = nextSource();
    const expired = await begin(p, { source });
    await db.query(`update public.staff_passkey_challenges set expires_at = now() - interval '1 second' where id = $1`, [expired.challenge_id]);
    expect(await take(expired.challenge_id, "register", a.assets[0]!.qr, source)).toMatchObject({ ok: false, code: "challenge_invalid" });
    const other = await begin(p, { source });
    expect(await take(other.challenge_id, "register", a.assets[1]!.qr, source)).toMatchObject({ ok: false, code: "challenge_invalid" });   // a different label
    expect(await take(other.challenge_id, "sign_in", a.assets[0]!.qr, source)).toMatchObject({ ok: false, code: "challenge_invalid" });    // wrong purpose
  });

  it("a new registration attempt replaces the person's earlier unused one", async () => {
    const p = await newPerson();
    const source = nextSource();
    const first = await begin(p, { source });
    const second = await begin(p, { source });
    expect(await take(first.challenge_id, "register", a.assets[0]!.qr, source)).toMatchObject({ ok: false, code: "challenge_invalid" });
    expect(await take(second.challenge_id, "register", a.assets[0]!.qr, source)).toMatchObject({ ok: true });
  });

  it("refuses the same credential twice, and keeps one user handle per person", async () => {
    const p = await newPerson();
    const q = await newPerson();
    const first = await enrol(p, { handle: b64u(16) });
    const source = nextSource();
    const again = await begin(p, { source, handle: b64u(16) });
    expect(again.user_handle).toBe(first.begin.user_handle);           // the person keeps their first handle
    expect(again.exclude).toEqual([first.credentialId]);               // the phone is told not to re-enrol it
    await take(again.challenge_id, "register", a.assets[0]!.qr, source);
    expect(await finish(again.challenge_id, { credentialId: first.credentialId })).toMatchObject({ ok: false, code: "passkey_exists" });
    // Someone else cannot claim the same credential either.
    const qSource = nextSource();
    const qb = await begin(q, { source: qSource });
    await take(qb.challenge_id, "register", a.assets[0]!.qr, qSource);
    expect(await finish(qb.challenge_id, { credentialId: first.credentialId })).toMatchObject({ ok: false, code: "passkey_exists" });
    expect(qb.user_handle).not.toBe(first.begin.user_handle);
  });

  it("tidies the label: control characters removed, 40 characters at most, a default when blank", async () => {
    const p = await newPerson();
    const long = await enrol(p, { label: `  ${"x".repeat(60)}\u0007\n  ` });
    expect((await keyRow(long.passkeyId)).label).toBe("x".repeat(40));
    const blank = await enrol(p, { label: "   " });
    expect((await keyRow(blank.passkeyId)).label).toBe("My phone");
    const ctl = await enrol(p, { label: "Bad\u0002\u0001Label" });
    expect((await keyRow(ctl.passkeyId)).label).toBe("Bad Label");
  });

  it("rejects malformed credential data", async () => {
    const p = await newPerson();
    const source = nextSource();
    const b0 = await begin(p, { source });
    await take(b0.challenge_id, "register", a.assets[0]!.qr, source);
    expect(await finish(b0.challenge_id, { credentialId: "short" })).toMatchObject({ ok: false, code: "bad_request" });
    expect(await finish(b0.challenge_id, { deviceType: "laptop" })).toMatchObject({ ok: false, code: "bad_request" });
  });
});

describe("signing in with a passkey", () => {
  it("opens a 10-minute session for the scanned label, stores only a hash of the token, and counts the use", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const r = await signIn(e.credentialId, { count: 0 });
    expect(r.result).toMatchObject({ ok: true, staff_name: expect.stringContaining("Passkey Person") });
    const row = await keyRow(e.passkeyId);
    expect(row.last_used_at).not.toBeNull();
    const sessions = (await db.query<Json>(`select * from public.staff_passkey_sessions where passkey_id = $1`, [e.passkeyId])).rows;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.token_hash).toBe(sha256(r.token));
    expect(sessions[0]!.token_hash).not.toBe(r.token);
    const mins = (new Date(sessions[0]!.expires_at).getTime() - Date.now()) / 60_000;
    expect(mins).toBeGreaterThan(9);
    expect(mins).toBeLessThanOrEqual(10);
    expect(sessions[0]!.asset_id).toBe(a.assets[0]!.id);
    expect(await events(p.personId)).toEqual(["registered", "signed_in"]);
  });

  it("gives the same answer for an unknown, revoked or other-facility credential, so it cannot be used to probe", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const unknown = (await signIn(b64u())).result;
    const wrongFacility = (await signIn(e.credentialId, { org: b })).result;
    await svc(`select public.passkey_revoke_own($1, $2, $3, null, $4, null) as r`, [a.assets[0]!.qr, p.ref, p.hash, nextSource()]);
    const revoked = (await signIn(e.credentialId)).result;
    for (const r of [unknown, wrongFacility, revoked]) expect(r).toMatchObject(GENERIC);
    expect(unknown).toEqual(wrongFacility);
    expect(unknown).toEqual(revoked);
  });

  it("only works at facilities where the person is active staff", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    expect((await signIn(e.credentialId)).result).toMatchObject({ ok: true });
    expect((await signIn(e.credentialId, { org: b })).result).toMatchObject(GENERIC);
  });

  it("ties the challenge to the label that began it", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const source = nextSource();
    const s1 = await svc(`select public.passkey_signin_begin($1, $2, $3) as r`, [a.assets[0]!.qr, source, b64u()]);
    const s2 = await svc(`select public.passkey_signin_credential($1, $2, $3, $4) as r`, [s1.challenge_id, a.assets[1]!.qr, e.credentialId, source]);
    expect(s2).toMatchObject({ ok: false, code: "challenge_invalid" });
  });

  it("rejects a bad label", async () => {
    expect(await svc(`select public.passkey_signin_begin('no-such-label', $1, $2) as r`, [nextSource(), b64u()])).toMatchObject({ ok: false, code: "label_invalid" });
  });

  it("does not open a session when the phone did not verify the person (fingerprint, face or screen lock)", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const r = await signIn(e.credentialId, { verified: false });
    expect(r.result).toMatchObject(GENERIC);
    expect((await db.query(`select 1 from public.staff_passkey_sessions where passkey_id = $1`, [e.passkeyId])).rows).toHaveLength(0);
    expect(await events(p.personId)).toEqual(["registered", "sign_in_failed"]);
  });

  it("a challenge opens one session at most", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const r = await signIn(e.credentialId);
    const again = await svc(`select public.passkey_signin_finish($1, $2, 1, true, $3, $4) as r`, [r.challengeId, r.passkeyId, sha256(b64u()), nextSource()]);
    expect(again).toMatchObject({ ok: false, code: "challenge_invalid" });
  });

  it("requires the counter to move forward, and revokes a credential whose counter goes back (a copied key)", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    expect((await signIn(e.credentialId, { count: 5 })).result).toMatchObject({ ok: true });
    expect((await signIn(e.credentialId, { count: 6 })).result).toMatchObject({ ok: true });
    const replay = await signIn(e.credentialId, { count: 6 });
    expect(replay.result).toMatchObject(GENERIC);
    expect(await keyRow(e.passkeyId)).toMatchObject({ revoked_reason: "counter_anomaly" });
    expect((await signIn(e.credentialId, { count: 50 })).result).toMatchObject(GENERIC);   // stays revoked
    expect(await events(p.personId)).toContain("revoked_counter_anomaly");
  });

  it("accepts a counter that is always 0 (many phones), because there is nothing to compare", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    for (let i = 0; i < 3; i++) expect((await signIn(e.credentialId, { count: 0 })).result).toMatchObject({ ok: true });
    expect(await keyRow(e.passkeyId)).toMatchObject({ revoked_at: null });
  });

  it("counts failures like wrong PINs and then blocks that place, without blocking other places", async () => {
    const source = nextSource();
    for (let i = 0; i < 5; i++) expect((await signIn(b64u(), { source })).result).toMatchObject(GENERIC);
    const blocked = await signIn(b64u(), { source });
    expect(blocked).toMatchObject({ step: "begin", result: { ok: false, code: "rate_limited" } });
    expect((await signIn(b64u(), { source: nextSource() })).step).toBe("credential");
  });

  it("stops working for a person whose PIN credential is not active (e.g. awaiting a new setup code)", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    // Simulate a person who is mid-reset without the trigger having revoked the key yet.
    await db.exec(`alter table public.people disable trigger staff_passkeys_on_credential_change`);
    await db.query(`update public.people set credential_state = 'setup_pending', pin_hash = null where id = $1`, [p.personId]);
    await db.exec(`alter table public.people enable trigger staff_passkeys_on_credential_change`);
    expect((await signIn(e.credentialId)).result).toMatchObject(GENERIC);
  });
});

describe("using a passkey session on the existing Collect and Return screen", () => {
  it("collects and returns exactly like a PIN sign-in, for the same person", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const qr = a.assets[1]!.qr;
    const s = await signIn(e.credentialId, { qr });
    expect(await sessionAct(s.token, { qr, action: "lookup" })).toMatchObject({ ok: true, state: "available" });
    expect(await sessionAct(s.token, { qr, action: "collect" })).toMatchObject({ ok: true, action: "collect" });
    // The item is now genuinely held by this person: a PIN sign-in sees it as theirs and can return it.
    expect(await act(db, { action: "lookup", pin: p.pin, ref: p.ref, facilityId: a.facilityId, qr })).toMatchObject({ ok: true, state: "held_by_you" });
    expect(await sessionAct(s.token, { qr, action: "return" })).toMatchObject({ ok: true, action: "return" });
    expect(await act(db, { action: "lookup", pin: p.pin, ref: p.ref, facilityId: a.facilityId, qr })).toMatchObject({ ok: true, state: "available" });
  });

  it("is idempotent: the same key twice gives one collection", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const qr = a.assets[2]!.qr;
    const s = await signIn(e.credentialId, { qr });
    const key = `idem-${b64u(8)}`;
    const first = await sessionAct(s.token, { qr, action: "collect", key });
    const second = await sessionAct(s.token, { qr, action: "collect", key });
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: true });
    const events = (await db.query<{ n: number }>(`select count(*)::int n from public.asset_events where idempotency_key = $1`, [key])).rows[0]!.n;
    expect(events).toBe(1);
    await sessionAct(s.token, { qr, action: "return" });
  });

  it("is limited to the label it was opened for", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const s = await signIn(e.credentialId, { qr: a.assets[0]!.qr });
    expect(await sessionAct(s.token, { qr: a.assets[1]!.qr })).toMatchObject({ ok: false, code: "session_expired" });
    expect(await sessionAct(s.token, { qr: a.assets[0]!.qr })).toMatchObject({ ok: true });
  });

  it("ends after 10 minutes, and an unknown token does nothing", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const s = await signIn(e.credentialId);
    await db.query(`update public.staff_passkey_sessions set expires_at = now() - interval '1 second' where token_hash = $1`, [sha256(s.token)]);
    expect(await sessionAct(s.token)).toMatchObject({ ok: false, code: "session_expired" });
    expect(await sessionAct(b64u())).toMatchObject({ ok: false, code: "session_expired" });
    expect(await svc(`select public.passkey_perform_asset_action('nothex', $1, 'lookup', 'k', $2) as r`, [a.assets[0]!.qr, nextSource()])).toMatchObject({ ok: false, code: "bad_request" });
  });

  it("cannot be used with a bad label", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const s = await signIn(e.credentialId);
    expect(await sessionAct(s.token, { qr: "no-such-label" })).toMatchObject({ ok: false, code: "label_invalid" });
  });

  it("keeps every existing rule: a person who left cannot collect even with an unexpired session", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const s = await signIn(e.credentialId);
    await mgr(a.userId, `select public.set_staff_active($1, false) as r`, [p.id]);
    expect(await sessionAct(s.token)).toMatchObject({ ok: false, code: "session_expired" });
  });
});

describe("a person's own passkeys", () => {
  it("lists them with a PIN or a passkey session, without any key material", async () => {
    const p = await newPerson();
    const e1 = await enrol(p, { label: "Work phone" });
    await enrol(p, { label: "Old phone" });
    const byPin = await svc(`select public.passkey_list_own($1, $2, $3, null, $4) as r`, [a.assets[0]!.qr, p.ref, p.hash, nextSource()]);
    expect(byPin.ok).toBe(true);
    expect(byPin.passkeys.map((k: Json) => k.label)).toEqual(["Work phone", "Old phone"]);
    for (const k of byPin.passkeys) expect(Object.keys(k).sort()).toEqual(["backed_up", "created_at", "device_type", "id", "label", "last_used_at"]);
    const s = await signIn(e1.credentialId);
    const bySession = await svc(`select public.passkey_list_own($1, null, null, $2, $3) as r`, [a.assets[0]!.qr, sha256(s.token), nextSource()]);
    expect(bySession.passkeys).toHaveLength(2);
    expect(await svc(`select public.passkey_list_own($1, $2, $3, null, $4) as r`, [a.assets[0]!.qr, p.ref, randomHash(), nextSource()])).toMatchObject({ ok: false, code: "invalid_pin" });
  });

  it("removes one passkey, and its sessions stop at once; the others keep working", async () => {
    const p = await newPerson();
    const lost = await enrol(p, { label: "Lost phone" });
    const keep = await enrol(p, { label: "New phone" });
    const s = await signIn(lost.credentialId);
    expect(await sessionAct(s.token)).toMatchObject({ ok: true });
    const r = await svc(`select public.passkey_revoke_own($1, $2, $3, null, $4, $5) as r`, [a.assets[0]!.qr, p.ref, p.hash, nextSource(), lost.passkeyId]);
    expect(r).toMatchObject({ ok: true, revoked: 1 });
    expect(await sessionAct(s.token)).toMatchObject({ ok: false, code: "session_expired" });
    expect((await signIn(lost.credentialId)).result).toMatchObject(GENERIC);
    expect((await signIn(keep.credentialId)).result).toMatchObject({ ok: true });
    expect(await keyRow(lost.passkeyId)).toMatchObject({ revoked_reason: "staff" });
    expect(await events(p.personId)).toContain("revoked_by_staff");
  });

  it("removes all of them at once, using a passkey session", async () => {
    const p = await newPerson();
    const e1 = await enrol(p);
    await enrol(p);
    const s = await signIn(e1.credentialId);
    const r = await svc(`select public.passkey_revoke_own($1, null, null, $2, $3, null) as r`, [a.assets[0]!.qr, sha256(s.token), nextSource()]);
    expect(r).toMatchObject({ ok: true, revoked: 2 });
    expect((await signIn(e1.credentialId)).result).toMatchObject(GENERIC);
  });

  it("cannot remove somebody else's passkey, or one that does not exist", async () => {
    const p = await newPerson();
    const q = await newPerson();
    const theirs = await enrol(q);
    const r = await svc(`select public.passkey_revoke_own($1, $2, $3, null, $4, $5) as r`, [a.assets[0]!.qr, p.ref, p.hash, nextSource(), theirs.passkeyId]);
    expect(r).toMatchObject({ ok: false, code: "not_found" });
    expect(await svc(`select public.passkey_revoke_own($1, $2, $3, null, $4, gen_random_uuid()) as r`, [a.assets[0]!.qr, p.ref, p.hash, nextSource()])).toMatchObject({ ok: false, code: "not_found" });
    expect(await keyRow(theirs.passkeyId)).toMatchObject({ revoked_at: null });
  });
});

describe("revoking for a lost phone or someone who has left", () => {
  it("a manager with the staff permission switches passkeys off, and it is audited", async () => {
    const p = await newPerson();
    const e1 = await enrol(p);
    const e2 = await enrol(p);
    const s = await signIn(e1.credentialId);
    const r = await mgr(a.userId, `select public.revoke_staff_passkeys($1, null) as r`, [p.id]);
    expect(r).toMatchObject({ ok: true, revoked: 2 });
    expect(await sessionAct(s.token)).toMatchObject({ ok: false, code: "session_expired" });
    expect((await signIn(e2.credentialId)).result).toMatchObject(GENERIC);
    expect(await keyRow(e1.passkeyId)).toMatchObject({ revoked_reason: "manager", revoked_by_user: a.userId });
    const audit = (await db.query<Json>(`select * from public.audit_log where action = 'staff_passkeys_revoked' and subject_id = $1`, [p.id])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]!.detail).toContain("2 passkeys");
    expect(audit[0]!.actor_user_id).toBe(a.userId);
    // The PIN still works: only passkeys were switched off.
    expect(await act(db, { action: "lookup", pin: p.pin, ref: p.ref, facilityId: a.facilityId, qr: a.assets[0]!.qr })).toMatchObject({ ok: true });
  });

  it("can switch off one passkey, and records nothing when there is nothing to revoke", async () => {
    const p = await newPerson();
    const e1 = await enrol(p);
    const e2 = await enrol(p);
    expect(await mgr(a.userId, `select public.revoke_staff_passkeys($1, $2) as r`, [p.id, e1.passkeyId])).toMatchObject({ ok: true, revoked: 1 });
    expect((await signIn(e2.credentialId)).result).toMatchObject({ ok: true });
    expect(await mgr(a.userId, `select public.revoke_staff_passkeys($1, $2) as r`, [p.id, e1.passkeyId])).toMatchObject({ ok: true, revoked: 0 });
    const audit = (await db.query(`select 1 from public.audit_log where action = 'staff_passkeys_revoked' and subject_id = $1`, [p.id])).rows;
    expect(audit).toHaveLength(1);
  });

  it("is refused for another organisation's manager, and for signed-out callers", async () => {
    const p = await newPerson();
    await enrol(p);
    await expect(mgr(U_B, `select public.revoke_staff_passkeys($1, null) as r`, [p.id])).rejects.toThrow();
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.revoke_staff_passkeys($1, null)`, [p.id]))).rejects.toThrow();
    await expect(withRole(db, "service_role", null, (tx) => tx.query(`select public.revoke_staff_passkeys($1, null)`, [p.id]))).rejects.toThrow();
    expect((await db.query(`select 1 from public.staff_passkeys where person_id = $1 and revoked_at is null`, [p.personId])).rows).toHaveLength(1);
  });

  it("a person who leaves loses every passkey at once, and reactivating them does not bring them back", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const s = await signIn(e.credentialId);
    await mgr(a.userId, `select public.set_staff_active($1, false) as r`, [p.id]);
    expect(await keyRow(e.passkeyId)).toMatchObject({ revoked_reason: "departed" });
    expect(await sessionAct(s.token)).toMatchObject({ ok: false, code: "session_expired" });
    expect((await signIn(e.credentialId)).result).toMatchObject(GENERIC);
    await mgr(a.userId, `select public.set_staff_active($1, true) as r`, [p.id]);
    expect((await signIn(e.credentialId)).result).toMatchObject(GENERIC);
    expect(await events(p.personId)).toContain("revoked_departed");
    expect(await begin(p)).toMatchObject({ ok: true });   // they can enrol a fresh passkey with their PIN
  });

  it("leaving one facility keeps the passkeys while the person still works at another", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const annex = (await mgr<string>(a.userId, `select public.create_facility($1, 'Passkey Annexe', 'Australia/Melbourne') as r`, [a.orgId]));
    await mgr(a.userId, `select public.assign_staff_to_facility($1, $2) as r`, [p.id, annex]);
    await mgr(a.userId, `select public.set_staff_active($1, false) as r`, [p.id]);
    expect(await keyRow(e.passkeyId)).toMatchObject({ revoked_at: null });
  });

  it("a PIN reset ends the person's passkeys, and setting a new PIN does not bring them back", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const s = await signIn(e.credentialId);
    const code = "RSET2345";
    await mgr(a.userId, `select public.issue_setup_code($1, null, $2) as r`, [p.id, hashSetupCode(PEPPER, a.orgId, p.ref, code)]);
    expect(await keyRow(e.passkeyId)).toMatchObject({ revoked_reason: "pin_reset" });
    expect(await sessionAct(s.token)).toMatchObject({ ok: false, code: "session_expired" });
    const done = await svc(`select public.complete_pin_setup($1, $2, $3, $4, 'src:setup') as r`,
      [a.facilityId, p.ref, hashSetupCode(PEPPER, a.orgId, p.ref, code), hashSignIn(PEPPER, a.orgId, p.ref, "918273")]);
    expect(done).toMatchObject({ ok: true });
    expect((await signIn(e.credentialId)).result).toMatchObject(GENERIC);
  });

  it("removing a person's details (their Employee ID) ends their passkeys as well", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    await db.query(`update public.people set employee_ref = null where id = $1`, [p.personId]);
    expect(await keyRow(e.passkeyId)).toMatchObject({ revoked_reason: "erased" });
    expect(await events(p.personId)).toContain("revoked_erased");
  });

  it("anonymising a person (after deactivation) leaves no working passkey", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    await mgr(a.userId, `select public.set_staff_active($1, false) as r`, [p.id]);
    await mgr(a.userId, `select public.anonymise_staff($1) as r`, [p.id]);
    expect((await db.query(`select 1 from public.staff_passkeys where person_id = $1 and revoked_at is null`, [p.personId])).rows).toHaveLength(0);
    expect((await signIn(e.credentialId)).result).toMatchObject(GENERIC);
  });
});

describe("what a manager can see", () => {
  it("lists staff with how many working passkeys each has, and a person's passkeys without any key material", async () => {
    const p = await newPerson();
    const e1 = await enrol(p, { label: "Phone one" });
    await enrol(p, { label: "Phone two" });
    await signIn(e1.credentialId);
    await mgr(a.userId, `select public.revoke_staff_passkeys($1, $2) as r`, [p.id, e1.passkeyId]);
    const list = await mgr<Json[]>(a.userId, `select public.list_staff_passkeys($1) as r`, [a.facilityId]);
    const me = list.find((x) => x.staff_id === p.id)!;
    expect(me).toMatchObject({ active_passkeys: 1, employee_ref: p.ref });
    const details = await mgr<Json[]>(a.userId, `select public.staff_passkey_details($1) as r`, [p.id]);
    expect(details.map((d) => d.label).sort()).toEqual(["Phone one", "Phone two"]);
    expect(details.find((d) => d.label === "Phone one")).toMatchObject({ revoked_reason: "manager" });
    for (const d of details) expect(Object.keys(d).join(",")).not.toMatch(/credential|public_key|user_handle/);
  });

  it("includes people who have left (with their passkeys already off) and says who is still active", async () => {
    const p = await newPerson();
    const e = await enrol(p, { label: "Leaver phone" });
    expect(e.passkeyId).toBeTruthy();
    await db.query(`update public.staff set active = false where id = $1`, [p.id]);
    const list = await mgr<Json[]>(a.userId, `select public.list_staff_passkeys($1) as r`, [a.facilityId]);
    const gone = list.find((x) => x.staff_id === p.id);
    expect(gone).toMatchObject({ staff_active: false });
    expect(list.filter((x) => x.staff_active === true).length).toBeGreaterThan(0);
    // active people sort first
    const firstInactive = list.findIndex((x) => x.staff_active === false);
    expect(list.slice(0, firstInactive).every((x) => x.staff_active === true)).toBe(true);
  });

  it("is limited to the manager's own organisation", async () => {
    const q = await newPerson(b);
    await expect(mgr(a.userId, `select public.staff_passkey_details($1) as r`, [q.id])).rejects.toThrow();
    await expect(mgr(a.userId, `select public.list_staff_passkeys($1) as r`, [b.facilityId])).rejects.toThrow();
    await expect(mgr(a.userId, `select public.revoke_staff_passkeys($1, null) as r`, [q.id])).rejects.toThrow();
  });
});

describe("one organisation's passkey cannot be used in another", () => {
  it("a credential made in organisation A does not sign in at organisation B's labels, and B's staff are unaffected", async () => {
    const p = await newPerson(a);
    const q = await newPerson(b);
    const ea = await enrol(p);
    const eb = await enrol(q, { qr: b.assets[0]!.qr });
    expect((await signIn(ea.credentialId, { org: b })).result).toMatchObject(GENERIC);
    expect((await signIn(eb.credentialId, { org: a })).result).toMatchObject(GENERIC);
    expect((await signIn(eb.credentialId, { org: b })).result).toMatchObject({ ok: true });
    await mgr(a.userId, `select public.revoke_staff_passkeys($1, null) as r`, [p.id]);
    expect(await keyRow(eb.passkeyId)).toMatchObject({ revoked_at: null });
  });
});

describe("tables, history and permissions", () => {
  it("the history of passkey events is append-only, even for the database owner", async () => {
    const p = await newPerson();
    await enrol(p);
    await expect(db.query(`update public.staff_passkey_events set detail = 'x' where person_id = $1`, [p.personId])).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.staff_passkey_events where person_id = $1`, [p.personId])).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.staff_passkey_events`)).rejects.toThrow(/append-only/);
  });

  it("no app role can read or write the passkey tables directly", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const)
      for (const t of ["staff_passkeys", "staff_passkey_challenges", "staff_passkey_sessions", "staff_passkey_events"]) {
        await expect(withRole(db, role, role === "authenticated" ? a.userId : null, (tx) => tx.query(`select * from public.${t}`))).rejects.toThrow(/permission denied/);
        await expect(withRole(db, role, role === "authenticated" ? a.userId : null, (tx) => tx.query(`delete from public.${t}`))).rejects.toThrow(/permission denied/);
      }
    const rls = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relname in ('staff_passkeys','staff_passkey_challenges','staff_passkey_sessions','staff_passkey_events')`);
    expect(rls.rows).toHaveLength(4);
    for (const r of rls.rows) expect(r.relrowsecurity).toBe(true);
  });

  it("staff functions are for the server only; manager functions for signed-in users only; helpers for nobody", async () => {
    const staffFns = ["passkey_register_begin(text,text,text,text,text,text)", "passkey_challenge_take(uuid,text,text,text)",
      "passkey_register_finish(uuid,text,text,bigint,text[],text,boolean,text)", "passkey_signin_begin(text,text,text)",
      "passkey_signin_credential(uuid,text,text,text)", "passkey_signin_failed(uuid,uuid,text,boolean)",
      "passkey_signin_finish(uuid,uuid,bigint,boolean,text,text)", "passkey_perform_asset_action(text,text,text,text,text,text,text,text)",
      "passkey_list_own(text,text,text,text,text)", "passkey_revoke_own(text,text,text,text,text,uuid)"];
    const managerFns = ["list_staff_passkeys(uuid)", "staff_passkey_details(uuid)", "revoke_staff_passkeys(uuid,uuid)"];
    const helperFns = ["_passkey_revoke(uuid,uuid,text,uuid,uuid)", "_passkey_actor(text,text,text,text,text)", "_passkey_purge()", "_passkey_source(text)",
      "_passkeys_staff_left()", "_passkeys_credential_changed()", "staff_passkey_events_immutable()"];
    const can = async (role: string, fn: string) =>
      (await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.${fn}', 'execute') ok`, [role])).rows[0]!.ok;
    for (const fn of staffFns) {
      expect(await can("service_role", fn), fn).toBe(true);
      expect(await can("anon", fn), fn).toBe(false);
      expect(await can("authenticated", fn), fn).toBe(false);
    }
    for (const fn of managerFns) {
      expect(await can("authenticated", fn), fn).toBe(true);
      expect(await can("anon", fn), fn).toBe(false);
      expect(await can("service_role", fn), fn).toBe(false);
    }
    for (const fn of helperFns) for (const role of ["anon", "authenticated", "service_role"]) expect(await can(role, fn), `${role} ${fn}`).toBe(false);
  });

  it("staff passkey functions refuse to run for a signed-in manager or a signed-out visitor", async () => {
    await expect(withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.passkey_signin_begin($1, 'src:x', $2)`, [a.assets[0]!.qr, b64u()]))).rejects.toThrow(/permission denied/);
    await expect(withRole(db, "anon", null, (tx) => tx.query(`select public.passkey_signin_begin($1, 'src:x', $2)`, [a.assets[0]!.qr, b64u()]))).rejects.toThrow(/permission denied/);
  });

  it("every database function added keeps a fixed search path", async () => {
    const rows = (await db.query<{ proname: string; cfg: string[] | null }>(
      `select proname, proconfig cfg from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'passkey\\_%' or proname like '\\_passkey%' or proname in ('list_staff_passkeys','staff_passkey_details','revoke_staff_passkeys','staff_passkey_events_immutable'))`)).rows;
    expect(rows.length).toBe(20);
    for (const r of rows) expect((r.cfg ?? []).join(","), r.proname).toMatch(/search_path/);
  });

  it("the audit log accepts the new action and still accepts the old ones", async () => {
    const def = (await db.query<{ d: string }>(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'audit_log_action_check'`)).rows[0]!.d;
    for (const v of ["staff_passkeys_revoked", "asset_hold_released", "handover_confirmed", "guest_registered", "staff_created", "plan_changed"])
      expect(def, v).toContain(`'${v}'`);
  });

  it("every reason a passkey can be switched off has a plain-English label", async () => {
    const def = (await db.query<{ d: string }>(`select pg_get_constraintdef(c.oid) d from pg_constraint c join pg_class t on t.oid = c.conrelid
       where t.relname = 'staff_passkeys' and pg_get_constraintdef(c.oid) like '%revoked_reason%in%'`)).rows[0]!.d;
    const inDb = [...def.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
    expect(inDb).toEqual([...PASSKEY_REVOKED_REASONS].sort());
    for (const r of PASSKEY_REVOKED_REASONS) expect(PASSKEY_REVOKED_LABEL[r].length).toBeGreaterThan(10);
  });

  it("old purged rows are removed by the tidy-up and live ones are kept", async () => {
    const p = await newPerson();
    const e = await enrol(p);
    const s = await signIn(e.credentialId);
    await db.query(`update public.staff_passkey_sessions set expires_at = now() - interval '3 days' where token_hash = $1`, [sha256(s.token)]);
    await db.query(`update public.staff_passkey_challenges set expires_at = now() - interval '3 days' where person_id = $1`, [p.personId]);
    // The tidy-up runs on a fraction of calls; call it enough times that it certainly ran (and is harmless to repeat).
    for (let i = 0; i < 80; i++) await db.query(`select public._passkey_purge()`);
    expect((await db.query(`select 1 from public.staff_passkey_sessions where token_hash = $1`, [sha256(s.token)])).rows).toHaveLength(0);
    expect(await keyRow(e.passkeyId)).toMatchObject({ revoked_at: null });
  });
});
