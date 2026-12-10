import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { PEPPER, act, addStaffWithPin, buildFixtures, createDb, withRole, type Fixtures, type Org } from "./helpers";
import { VirtualAuthenticator } from "../helpers/virtual-authenticator";
import { base64urlToBuffer, bufferToBase64url, createPasskey, getPasskey, passkeysSupported } from "@/lib/passkey-browser";

vi.mock("server-only", () => ({}));
const {
  passkeyConfig, passkeyListOwn, passkeyPerformAction, passkeyRegisterOptions, passkeyRegisterVerify, passkeyRevokeOwn, passkeySignInOptions, passkeySignInVerify,
} = await import("@/lib/staff-passkeys");
import type { PasskeyDeps, Rpc } from "@/lib/staff-passkeys";

let db: PGlite;
let f: Fixtures;
let a: Org;
beforeAll(async () => { db = await createDb(); f = await buildFixtures(db); a = f.a; });
afterAll(async () => { await db.close(); });

const ORIGIN = "https://assettap.test";
const RP = "assettap.test";
const calls: string[] = [];
/** The same call the app makes through Supabase, answered by the real migrations. */
const rpc: Rpc = async (fn, args) => {
  calls.push(fn);
  try {
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
    const rows = await withRole(db, "service_role", null, async (tx) => (await tx.query<{ r: unknown }>(sql, keys.map((k) => args[k]))).rows);
    return { data: rows[0]!.r, error: null };
  } catch (e) {
    return { data: null, error: e };
  }
};
const enabledConfig = passkeyConfig({ APP_URL: ORIGIN, STAFF_PASSKEYS_ENABLED: true });
const deps: PasskeyDeps = { rpc, config: enabledConfig, pepper: PEPPER };

let n = 0;
const nextSource = () => `src:flow-${++n}`;
async function newPerson() {
  const ref = `flow-${++n}`;
  const pin = String(810000 + n);
  const made = await addStaffWithPin(db, a.userId, a, `Flow Person ${n}`, ref, pin);
  const personId = (await db.query<{ person_id: string }>(`select person_id from public.staff where id = $1`, [made.id])).rows[0]!.person_id;
  return { ref, pin, personId, staffId: made.id, name: `Flow Person ${n}` };
}
type Person = Awaited<ReturnType<typeof newPerson>>;
const qr = () => a.assets[0]!.qr;

/** Add a passkey the honest way. */
async function enrol(p: Person, phone = new VirtualAuthenticator(), o: { source?: string; label?: string } = {}) {
  const source = o.source ?? nextSource();
  const opts = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: p.pin, source });
  if (!opts.ok) throw new Error(`register options failed: ${JSON.stringify(opts)}`);
  const response = phone.create(opts.options, { origin: ORIGIN });
  const done = await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: opts.challengeId, response, label: o.label ?? "My phone", source });
  return { phone, opts, done };
}
/** Start a sign-in and return what the phone needs to answer. */
async function signInStart(source = nextSource(), token = qr()) {
  const s = await passkeySignInOptions(deps, { qrToken: token, source });
  if (!s.ok) throw new Error(`sign-in options failed: ${JSON.stringify(s)}`);
  return { s, source };
}
const sessionRows = async (personId: string) => (await db.query(`select 1 from public.staff_passkey_sessions where person_id = $1`, [personId])).rows.length;
const keyRows = async (personId: string) => (await db.query<Record<string, unknown>>(`select * from public.staff_passkeys where person_id = $1 order by created_at`, [personId])).rows;
const events = async (personId: string) =>
  (await db.query<{ type: string }>(`select type from public.staff_passkey_events where person_id = $1 order by id`, [personId])).rows.map((r) => r.type);

describe("configuration", () => {
  const base = { APP_URL: "https://assettap.example.com" };
  it("is off unless switched on", () => {
    expect(passkeyConfig(base).enabled).toBe(false);
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: false }).enabled).toBe(false);
  });
  it("uses the host of APP_URL by default", () => {
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: true })).toMatchObject({ enabled: true, rpId: "assettap.example.com", origins: ["https://assettap.example.com"] });
  });
  it("refuses an address that is not secure, except localhost for development", () => {
    expect(passkeyConfig({ APP_URL: "http://assettap.example.com", STAFF_PASSKEYS_ENABLED: true }).enabled).toBe(false);
    expect(passkeyConfig({ APP_URL: "http://localhost:3000", STAFF_PASSKEYS_ENABLED: true })).toMatchObject({ enabled: true, rpId: "localhost", origins: ["http://localhost:3000"] });
  });
  it("accepts a relying party that covers the origin (a parent domain), and refuses one that does not", () => {
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: true, WEBAUTHN_RP_ID: "example.com" })).toMatchObject({ enabled: true, rpId: "example.com" });
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: true, WEBAUTHN_RP_ID: "evil.com" }).enabled).toBe(false);
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: true, WEBAUTHN_RP_ID: "ample.com" }).enabled).toBe(false);   // not a suffix match on a label boundary
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: true, WEBAUTHN_ORIGINS: "https://assettap.example.com, https://app.assettap.example.com" }).origins).toHaveLength(2);
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: true, WEBAUTHN_ORIGINS: "https://assettap.example.com,https://evil.com" }).enabled).toBe(false);
  });
  it("turns the feature off rather than guessing when a value is malformed", () => {
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: true, WEBAUTHN_ORIGINS: "not a url" }).enabled).toBe(false);
    expect(passkeyConfig({ ...base, STAFF_PASSKEYS_ENABLED: true, WEBAUTHN_RP_ID: "https://assettap.example.com" }).enabled).toBe(false);
    expect(passkeyConfig({ APP_URL: "garbage", STAFF_PASSKEYS_ENABLED: true }).enabled).toBe(false);
  });
  it("when off, every operation says so and never touches the database", async () => {
    const off: PasskeyDeps = { ...deps, config: passkeyConfig({ APP_URL: ORIGIN }) };
    const before = calls.length;
    const unavailable = { ok: false, code: "passkeys_unavailable" };
    expect(await passkeyRegisterOptions(off, { qrToken: qr(), orgId: a.orgId, employeeRef: "x", pin: "123456", source: "s" })).toMatchObject(unavailable);
    expect(await passkeyRegisterVerify(off, { qrToken: qr(), challengeId: "x", response: {}, source: "s" })).toMatchObject(unavailable);
    expect(await passkeySignInOptions(off, { qrToken: qr(), source: "s" })).toMatchObject(unavailable);
    expect(await passkeySignInVerify(off, { qrToken: qr(), challengeId: "x", response: {}, source: "s" })).toMatchObject(unavailable);
    expect(await passkeyPerformAction(off, { session: "x", qrToken: qr(), action: "lookup", idempotencyKey: "k", source: "s" })).toMatchObject(unavailable);
    expect(await passkeyListOwn(off, { qrToken: qr(), who: { session: "x" }, source: "s" })).toMatchObject(unavailable);
    expect(await passkeyRevokeOwn(off, { qrToken: qr(), who: { session: "x" }, source: "s" })).toMatchObject(unavailable);
    expect(calls.length).toBe(before);
  });
});

describe("the whole journey with a real phone's cryptography", () => {
  it("add a passkey with Employee ID + PIN, then collect and return with it on the next scan", async () => {
    const p = await newPerson();
    const { phone, opts, done } = await enrol(p, new VirtualAuthenticator(), { label: "Sam's phone" });
    expect(done).toMatchObject({ ok: true, passkey: { label: "Sam's phone" } });
    // The options a browser needs: a discoverable credential, verified by the phone, for this site only, with no personal data in the handle.
    expect(opts.options).toMatchObject({
      rp: { id: RP }, attestation: "none", user: { name: p.ref, displayName: p.name },
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    expect(Buffer.from(opts.options.user.id, "base64url").length).toBe(32);
    expect(opts.options.user.id).not.toContain(p.ref);
    // Only the public credential is stored.
    const [row] = await keyRows(p.personId);
    expect(row!.credential_id).toBe(phone.id);
    expect(row!.public_key).toEqual(expect.any(String));
    expect(Object.keys(row!).filter((c) => /private|secret/.test(c))).toEqual([]);
    expect(row!.device_type).toBe("singleDevice");

    // Next scan: sign in with the phone and use the existing collect/return.
    const asset = a.assets[1]!;
    const { s, source } = await signInStart(undefined, asset.qr);
    expect(s).toMatchObject({ ok: true, facilityName: expect.any(String) });
    expect(s.options.allowCredentials ?? []).toEqual([]);   // nothing about who has passkeys is revealed
    const signed = await passkeySignInVerify(deps, { qrToken: asset.qr, challengeId: s.challengeId, response: phone.get(s.options, { origin: ORIGIN }), source });
    expect(signed).toMatchObject({ ok: true, staffName: p.name, session: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    if (!signed.ok) return;
    const run = (action: string) => passkeyPerformAction(deps, { session: signed.session, qrToken: asset.qr, action, idempotencyKey: `flow-${action}-${n}-${Math.random().toString(36).slice(2, 10)}`, source });
    expect(await run("lookup")).toMatchObject({ ok: true, state: "available" });
    expect(await run("collect")).toMatchObject({ ok: true, action: "collect" });
    // The same person, by PIN, sees it as theirs.
    expect(await act(db, { action: "lookup", pin: p.pin, ref: p.ref, facilityId: a.facilityId, qr: asset.qr })).toMatchObject({ state: "held_by_you" });
    expect(await run("return")).toMatchObject({ ok: true, action: "return" });
    expect(await events(p.personId)).toEqual(["registered", "signed_in"]);
  });

  it("a syncing passkey (iCloud Keychain, a password manager) is accepted and recorded as such", async () => {
    const p = await newPerson();
    const phone = new VirtualAuthenticator();
    const source = nextSource();
    const opts = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: p.pin, source });
    if (!opts.ok) throw new Error("options");
    const done = await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: opts.challengeId, response: phone.create(opts.options, { origin: ORIGIN, multiDevice: true }), source });
    expect(done).toMatchObject({ ok: true, passkey: { device_type: "multiDevice", backed_up: true } });
  });

  it("a person can list and remove their own passkeys with a passkey session", async () => {
    const p = await newPerson();
    const phone = new VirtualAuthenticator();
    const { done } = await enrol(p, phone, { label: "Old phone" });
    if (!done.ok) throw new Error("enrol");
    const { s, source } = await signInStart();
    const signed = await passkeySignInVerify(deps, { qrToken: qr(), challengeId: s.challengeId, response: phone.get(s.options, { origin: ORIGIN }), source });
    if (!signed.ok) throw new Error("sign in");
    const who = { session: signed.session };
    expect(await passkeyListOwn(deps, { qrToken: qr(), who, source })).toMatchObject({ ok: true, passkeys: [{ label: "Old phone" }] });
    expect(await passkeyRevokeOwn(deps, { qrToken: qr(), who, source, passkeyId: done.passkey.id })).toMatchObject({ ok: true, revoked: 1 });
    expect(await passkeyListOwn(deps, { qrToken: qr(), who, source })).toMatchObject({ ok: false, code: "session_expired" });
    expect(await passkeyRevokeOwn(deps, { qrToken: qr(), who: { orgId: a.orgId, employeeRef: p.ref, pin: p.pin }, source, passkeyId: "not-a-uuid" })).toMatchObject({ ok: false, code: "bad_request" });
  });

  it("registration cannot be started with a wrong PIN, and nothing is created", async () => {
    const p = await newPerson();
    const r = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: "000000", source: nextSource() });
    expect(r).toMatchObject({ ok: false, code: "invalid_pin" });
    expect(await keyRows(p.personId)).toHaveLength(0);
  });
});

describe("attacks on registration", () => {
  async function attempt(p: Person, make: (phone: VirtualAuthenticator, options: Parameters<VirtualAuthenticator["create"]>[0]) => unknown) {
    const phone = new VirtualAuthenticator();
    const source = nextSource();
    const opts = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: p.pin, source });
    if (!opts.ok) throw new Error("options");
    const result = await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: opts.challengeId, response: make(phone, opts.options), source });
    return { result, opts, source, phone };
  }

  it("a phone on the wrong website (phishing) cannot register", async () => {
    const p = await newPerson();
    const { result } = await attempt(p, (ph, o) => ph.create(o, { origin: "https://assettap.evil.test" }));
    expect(result).toMatchObject({ ok: false, code: "passkey_failed" });
    expect(await keyRows(p.personId)).toHaveLength(0);
  });
  it("a credential made for a different relying party cannot register", async () => {
    const p = await newPerson();
    const { result } = await attempt(p, (ph, o) => ph.create(o, { origin: ORIGIN, rpId: "evil.test" }));
    expect(result).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a phone that did not verify the person (no fingerprint, face or screen lock) cannot register", async () => {
    const p = await newPerson();
    const { result } = await attempt(p, (ph, o) => ph.create(o, { origin: ORIGIN, userVerified: false }));
    expect(result).toMatchObject({ ok: false, code: "passkey_failed" });
    expect(await keyRows(p.personId)).toHaveLength(0);
  });
  it("an answer signed over a different challenge is refused", async () => {
    const p = await newPerson();
    const { result } = await attempt(p, (ph, o) => ph.create(o, { origin: ORIGIN, challenge: Buffer.from("x".repeat(32)).toString("base64url") }));
    expect(result).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a failed attempt burns the challenge: the correct answer cannot be sent afterwards", async () => {
    const p = await newPerson();
    const bad = await attempt(p, (ph, o) => ph.create(o, { origin: "https://assettap.evil.test" }));
    expect(bad.result).toMatchObject({ ok: false });
    const retry = await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: bad.opts.challengeId, response: bad.phone.create(bad.opts.options, { origin: ORIGIN }), source: bad.source });
    expect(retry).toMatchObject({ ok: false, code: "challenge_invalid" });
    expect(await keyRows(p.personId)).toHaveLength(0);
  });
  it("a registration answer cannot be replayed for a later challenge", async () => {
    const p = await newPerson();
    const first = await attempt(p, (ph, o) => ph.create(o, { origin: ORIGIN }));
    expect(first.result).toMatchObject({ ok: true });
    const response = first.phone.create(first.opts.options, { origin: ORIGIN });
    const source = nextSource();
    const again = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: p.pin, source });
    if (!again.ok) throw new Error("options");
    expect(await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: again.challengeId, response, source })).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a challenge cannot be completed at a different label than the one it was issued for", async () => {
    const p = await newPerson();
    const phone = new VirtualAuthenticator();
    const source = nextSource();
    const opts = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: p.pin, source });
    if (!opts.ok) throw new Error("options");
    const r = await passkeyRegisterVerify(deps, { qrToken: a.assets[2]!.qr, challengeId: opts.challengeId, response: phone.create(opts.options, { origin: ORIGIN }), source });
    expect(r).toMatchObject({ ok: false, code: "challenge_invalid" });
  });
  it("garbage, oversized and malformed input is refused before the challenge is touched", async () => {
    const p = await newPerson();
    const source = nextSource();
    const opts = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: p.pin, source });
    if (!opts.ok) throw new Error("options");
    for (const response of [null, "x", {}, { id: "a", type: "public-key" }, { id: "a".repeat(5000), rawId: "a", type: "public-key", response: {} }])
      expect(await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: opts.challengeId, response, source })).toMatchObject({ ok: false, code: "bad_request" });
    expect(await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: "not-a-uuid", response: {}, source })).toMatchObject({ ok: false, code: "bad_request" });
    // The challenge is still usable by the honest phone.
    const phone = new VirtualAuthenticator();
    expect(await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: opts.challengeId, response: phone.create(opts.options, { origin: ORIGIN }), source })).toMatchObject({ ok: true });
  });
});

describe("attacks on sign-in", () => {
  async function enrolled() {
    const p = await newPerson();
    const { phone, done } = await enrol(p);
    if (!done.ok) throw new Error("enrol");
    return { p, phone, passkeyId: done.passkey.id };
  }
  const verify = (challengeId: string, response: unknown, source: string, token = qr()) => passkeySignInVerify(deps, { qrToken: token, challengeId, response, source });

  it("a phone on the wrong website (phishing) cannot sign in", async () => {
    const { phone } = await enrolled();
    const { s, source } = await signInStart();
    expect(await verify(s.challengeId, phone.get(s.options, { origin: "https://assettap.evil.test" }), source)).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("an assertion for another relying party is refused", async () => {
    const { phone } = await enrolled();
    const { s, source } = await signInStart();
    expect(await verify(s.challengeId, phone.get(s.options, { origin: ORIGIN, rpId: "evil.test" }), source)).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a forged or damaged signature is refused", async () => {
    const { p, phone } = await enrolled();
    const { s, source } = await signInStart();
    expect(await verify(s.challengeId, phone.get(s.options, { origin: ORIGIN, tamper: true }), source)).toMatchObject({ ok: false, code: "passkey_failed" });
    expect(await sessionRows(p.personId)).toBe(0);
  });
  it("someone else's key pair cannot sign in as the credential's owner", async () => {
    const { phone } = await enrolled();
    const attacker = new VirtualAuthenticator();
    Object.defineProperty(attacker, "credentialId", { value: phone.credentialId });   // knows the credential id, not the private key
    attacker.userHandle = phone.userHandle;
    const { s, source } = await signInStart();
    expect(await verify(s.challengeId, attacker.get(s.options, { origin: ORIGIN }), source)).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a phone that did not verify the person cannot sign in", async () => {
    const { p, phone } = await enrolled();
    const { s, source } = await signInStart();
    expect(await verify(s.challengeId, phone.get(s.options, { origin: ORIGIN, userVerified: false }), source)).toMatchObject({ ok: false, code: "passkey_failed" });
    expect(await sessionRows(p.personId)).toBe(0);
    expect(await events(p.personId)).toContain("sign_in_failed");
  });
  it("an assertion signed over an old challenge cannot be replayed on a new one", async () => {
    const { phone } = await enrolled();
    const first = await signInStart();
    const old = phone.get(first.s.options, { origin: ORIGIN });
    expect(await verify(first.s.challengeId, old, first.source)).toMatchObject({ ok: true });
    const second = await signInStart();
    expect(await verify(second.s.challengeId, old, second.source)).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a challenge works once: the same assertion cannot open a second session", async () => {
    const { phone } = await enrolled();
    const { s, source } = await signInStart();
    const answer = phone.get(s.options, { origin: ORIGIN });
    expect(await verify(s.challengeId, answer, source)).toMatchObject({ ok: true });
    expect(await verify(s.challengeId, answer, source)).toMatchObject({ ok: false, code: "challenge_invalid" });
  });
  it("must name the person it belongs to: a missing or different user handle is refused", async () => {
    const { phone } = await enrolled();
    const a1 = await signInStart();
    expect(await verify(a1.s.challengeId, phone.get(a1.s.options, { origin: ORIGIN, userHandle: null }), a1.source)).toMatchObject({ ok: false, code: "passkey_failed" });
    const a2 = await signInStart();
    expect(await verify(a2.s.challengeId, phone.get(a2.s.options, { origin: ORIGIN, userHandle: Buffer.from("someone else".padEnd(32, "x")).toString("base64url") }), a2.source)).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a replayed or cloned credential (counter does not advance) is refused and switched off", async () => {
    const { p, phone, passkeyId } = await enrolled();
    const one = await signInStart();
    expect(await verify(one.s.challengeId, phone.get(one.s.options, { origin: ORIGIN, counter: 10 }), one.source)).toMatchObject({ ok: true });
    const two = await signInStart();
    expect(await verify(two.s.challengeId, phone.get(two.s.options, { origin: ORIGIN, counter: 10 }), two.source)).toMatchObject({ ok: false, code: "passkey_failed" });
    const [row] = await keyRows(p.personId);
    expect(row).toMatchObject({ id: passkeyId, revoked_reason: "counter_anomaly" });
    const three = await signInStart();
    expect(await verify(three.s.challengeId, phone.get(three.s.options, { origin: ORIGIN, counter: 99 }), three.source)).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a passkey does not sign in at another facility's label", async () => {
    const { phone } = await enrolled();
    const other = f.b.assets[0]!.qr;
    const { s, source } = await signInStart(undefined, other);
    expect(await verify(s.challengeId, phone.get(s.options, { origin: ORIGIN }), source, other)).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("a person who has left, or whose PIN was reset, cannot use their passkey any more", async () => {
    const { p, phone } = await enrolled();
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.set_staff_active($1, false)`, [p.staffId]));
    const { s, source } = await signInStart();
    expect(await verify(s.challengeId, phone.get(s.options, { origin: ORIGIN }), source)).toMatchObject({ ok: false, code: "passkey_failed" });
  });
  it("many failures from one place are rate limited like wrong PINs", async () => {
    const source = nextSource();
    const attacker = new VirtualAuthenticator();
    for (let i = 0; i < 5; i++) {
      const { s } = await signInStart(source);
      await verify(s.challengeId, attacker.get(s.options, { origin: ORIGIN }), source);
    }
    expect(await passkeySignInOptions(deps, { qrToken: qr(), source })).toMatchObject({ ok: false, code: "rate_limited" });
    expect(await passkeySignInOptions(deps, { qrToken: qr(), source: nextSource() })).toMatchObject({ ok: true });
  });
  it("malformed answers are refused", async () => {
    const { s, source } = await signInStart();
    for (const response of [null, "x", {}, { id: "a", rawId: "a", type: "public-key", response: { clientDataJSON: "a" } }])
      expect(await verify(s.challengeId, response, source)).toMatchObject({ ok: false, code: "bad_request" });
  });
});

describe("a passkey session used for actions", () => {
  async function session() {
    const p = await newPerson();
    const { phone } = await enrol(p);
    const { s, source } = await signInStart();
    const r = await passkeySignInVerify(deps, { qrToken: qr(), challengeId: s.challengeId, response: phone.get(s.options, { origin: ORIGIN }), source });
    if (!r.ok) throw new Error("sign in");
    return { p, session: r.session, source };
  }
  it("refuses a malformed or unknown session token", async () => {
    for (const t of ["", "short", "x".repeat(43), "!".repeat(43)])
      expect(await passkeyPerformAction(deps, { session: t, qrToken: qr(), action: "lookup", idempotencyKey: "k", source: "s" })).toMatchObject({ ok: false, code: "session_expired" });
  });
  it("is tied to the label it was opened for", async () => {
    const { session: s, source } = await session();
    expect(await passkeyPerformAction(deps, { session: s, qrToken: a.assets[1]!.qr, action: "lookup", idempotencyKey: "k", source })).toMatchObject({ ok: false, code: "session_expired" });
  });
  it("stops the moment the person is removed", async () => {
    const { p, session: s, source } = await session();
    await withRole(db, "authenticated", a.userId, (tx) => tx.query(`select public.set_staff_active($1, false)`, [p.staffId]));
    expect(await passkeyPerformAction(deps, { session: s, qrToken: qr(), action: "lookup", idempotencyKey: "k", source })).toMatchObject({ ok: false, code: "session_expired" });
  });
  it("database failures give a friendly message, never raw database text", async () => {
    const broken: PasskeyDeps = { ...deps, rpc: async () => ({ data: null, error: { message: 'relation "x" does not exist' } }) };
    const r = await passkeySignInOptions(broken, { qrToken: qr(), source: "s" });
    expect(r).toEqual({ ok: false, code: "server_error", message: "Something went wrong. Please try again." });
    const threw: PasskeyDeps = { ...deps, rpc: async () => { throw new Error("boom: secret"); } };
    expect(await passkeySignInOptions(threw, { qrToken: qr(), source: "s" })).toMatchObject({ ok: false, code: "server_error" });
  });
});

describe("the browser helper and the server agree", () => {
  type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const toBuf = base64urlToBuffer;
  /** A browser whose passkey provider is the virtual phone, speaking binary like a real one. */
  function stubBrowser(phone: VirtualAuthenticator, fail?: { name: string }) {
    vi.stubGlobal("window", { PublicKeyCredential: function PublicKeyCredential() {} });
    vi.stubGlobal("navigator", {
      credentials: {
        create: async ({ publicKey }: { publicKey: Json }) => {
          if (fail) throw Object.assign(new Error("x"), fail);
          const json = phone.create({ challenge: bufferToBase64url(publicKey.challenge), rp: publicKey.rp, user: { id: bufferToBase64url(publicKey.user.id) } }, { origin: ORIGIN });
          return { id: json.id, rawId: toBuf(json.rawId), authenticatorAttachment: "platform", getClientExtensionResults: () => ({}),
            response: { clientDataJSON: toBuf(json.response.clientDataJSON), attestationObject: toBuf(json.response.attestationObject), getTransports: () => ["internal"] } };
        },
        get: async ({ publicKey }: { publicKey: Json }) => {
          if (fail) throw Object.assign(new Error("x"), fail);
          const json = phone.get({ challenge: bufferToBase64url(publicKey.challenge), rpId: publicKey.rpId }, { origin: ORIGIN });
          return { id: json.id, rawId: toBuf(json.rawId), authenticatorAttachment: "platform", getClientExtensionResults: () => ({}),
            response: { clientDataJSON: toBuf(json.response.clientDataJSON), authenticatorData: toBuf(json.response.authenticatorData), signature: toBuf(json.response.signature),
              userHandle: json.response.userHandle ? toBuf(json.response.userHandle) : null } };
        },
      },
    });
  }
  afterAll(() => { vi.unstubAllGlobals(); });

  it("converts binary to and from base64url without loss", () => {
    for (const len of [0, 1, 2, 3, 31, 32, 33, 64, 255, 300]) {
      const bytes = new Uint8Array(len).map((_, i) => (i * 37 + len) & 0xff);
      const text = bufferToBase64url(bytes.buffer);
      expect(text).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(Buffer.from(text, "base64url").equals(Buffer.from(bytes))).toBe(true);
      expect(Buffer.from(base64urlToBuffer(text)).equals(Buffer.from(bytes))).toBe(true);
    }
  });

  it("add a passkey and sign in using only the helper's output, as the screens will", async () => {
    const p = await newPerson();
    const phone = new VirtualAuthenticator();
    stubBrowser(phone);
    expect(passkeysSupported()).toBe(true);

    const source = nextSource();
    const reg = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: p.pin, source });
    if (!reg.ok) throw new Error("options");
    const made = await createPasskey(reg.options);
    if (!made.ok) throw new Error(`create ${made.reason}`);
    expect(await passkeyRegisterVerify(deps, { qrToken: qr(), challengeId: reg.challengeId, response: made.response, label: "Helper phone", source })).toMatchObject({ ok: true, passkey: { label: "Helper phone" } });

    const { s, source: src2 } = await signInStart();
    const got = await getPasskey(s.options);
    if (!got.ok) throw new Error(`get ${got.reason}`);
    expect(got.response.response.userHandle).toBe(phone.userHandle);
    expect(await passkeySignInVerify(deps, { qrToken: qr(), challengeId: s.challengeId, response: got.response, source: src2 })).toMatchObject({ ok: true, staffName: p.name });
  });

  it("reports a dismissed prompt, an existing passkey and a missing browser feature in plain terms", async () => {
    const phone = new VirtualAuthenticator();
    const options = { challenge: "AAAA", rp: { id: RP, name: "AssetTap" }, user: { id: "AAAA", name: "x", displayName: "x" }, pubKeyCredParams: [] };
    stubBrowser(phone, { name: "NotAllowedError" });
    expect(await createPasskey(options as never)).toEqual({ ok: false, reason: "cancelled" });
    expect(await getPasskey({ challenge: "AAAA", rpId: RP } as never)).toEqual({ ok: false, reason: "cancelled" });
    stubBrowser(phone, { name: "InvalidStateError" });
    expect(await createPasskey(options as never)).toEqual({ ok: false, reason: "already_added" });
    stubBrowser(phone, { name: "SecurityError" });
    expect(await getPasskey({ challenge: "AAAA", rpId: RP } as never)).toEqual({ ok: false, reason: "failed" });
    vi.stubGlobal("window", {});
    expect(passkeysSupported()).toBe(false);
    expect(await createPasskey(options as never)).toEqual({ ok: false, reason: "unsupported" });
    expect(await getPasskey({ challenge: "AAAA", rpId: RP } as never)).toEqual({ ok: false, reason: "unsupported" });
  });
});

describe("follow-ups requested by the screens", () => {
  it("offers only signing methods whose signatures the sign-in check can accept (no post-quantum option)", async () => {
    const p = await newPerson();
    const opts = await passkeyRegisterOptions(deps, { qrToken: qr(), orgId: a.orgId, employeeRef: p.ref, pin: p.pin, source: nextSource() });
    if (!opts.ok) throw new Error("options failed");
    expect(opts.options.pubKeyCredParams.map((x: { alg: number }) => x.alg)).toEqual([-7, -257]);
  });

  it("gives the same opaque staff reference through PIN and passkey sign-in, without exposing the Employee ID or organisation id", async () => {
    const { hashStaffRef } = await import("@/lib/pin");
    const p = await newPerson();
    const e = await enrol(p);
    expect(e.done.ok).toBe(true);
    const { s, source } = await signInStart();
    const fin = await passkeySignInVerify(deps, { qrToken: qr(), challengeId: s.challengeId, response: e.phone.get(s.options, { origin: ORIGIN }), source });
    if (!fin.ok) throw new Error(`sign-in failed: ${JSON.stringify(fin)}`);
    const look = await passkeyPerformAction(deps, { session: fin.session, qrToken: qr(), action: "lookup", idempotencyKey: `ref-${n}-${Date.now()}`, source: nextSource() });
    expect(look.ok).toBe(true);
    const expected = hashStaffRef(PEPPER, a.orgId, p.ref);
    expect(look.staff_ref).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{32}$/);
    const raw = JSON.stringify(look);
    expect(raw).not.toContain(p.ref);
    expect(raw).not.toContain(a.orgId);
    expect(raw).not.toContain("employee_ref");
    expect(raw).not.toContain("org_id");
    const other = await newPerson();
    expect(hashStaffRef(PEPPER, a.orgId, other.ref)).not.toBe(expected);
  });
});

