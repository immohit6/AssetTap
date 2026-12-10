import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { hashSignIn, hashStaffRef } from "@/lib/pin";
import { logServerError } from "@/lib/log";
import type { StaffActionResult } from "@/lib/staff-api";

/**
 * Staff passkeys on personal phones (WebAuthn).
 *
 * Division of labour:
 *  - This file checks the cryptography with a vetted library (challenge, origin, relying party, signature, user verification) and makes the
 *    random values. It never decides who may do what.
 *  - The database decides everything else (see supabase/migrations/20270112000100_staff_passkeys.sql): single-use short-lived challenges,
 *    active staff at the scanned label's facility, revocation, rate limiting, audit, and running the real collect/return rules.
 *  - Only the PUBLIC credential is stored. The private key and the biometric stay on the phone.
 *
 * Everything takes its dependencies as a parameter so it can be tested without a network.
 */

export type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

export interface PasskeyConfig {
  enabled: boolean;
  rpId: string;
  rpName: string;
  origins: string[];
}
export interface PasskeyDeps {
  rpc: Rpc;
  config: PasskeyConfig;
  /** PIN_PEPPER, used only to hash a PIN for the registration step (same hash as ordinary sign-in). */
  pepper: string;
}

export type Failure = { ok: false; code: string; message: string };
export type Result<T> = ({ ok: true } & T) | Failure;

/** COSE algorithm ids we accept: -7 = ES256 (most phones), -257 = RS256 (some Windows devices). */
export const PASSKEY_ALGORITHMS = [-7, -257];

const MSG_FAILED = "That passkey didn't work. Use your Employee ID and PIN instead.";
const FAILED: Failure = { ok: false, code: "passkey_failed", message: MSG_FAILED };
const UNAVAILABLE: Failure = { ok: false, code: "passkeys_unavailable", message: "Passkeys aren't available right now. Use your Employee ID and PIN." };
const BAD: Failure = { ok: false, code: "bad_request", message: "Please try again." };
const SERVER: Failure = { ok: false, code: "server_error", message: "Something went wrong. Please try again." };

/**
 * Where passkeys may be used. A passkey is tied to one site name (the relying party id) and only works from exact origins, so:
 *  - the feature is OFF unless STAFF_PASSKEYS_ENABLED=1;
 *  - every origin must be https (or localhost for development) and sit on the relying party's host;
 *  - anything malformed turns the feature off instead of guessing.
 */
export function passkeyConfig(env: { APP_URL: string; STAFF_PASSKEYS_ENABLED?: boolean; WEBAUTHN_RP_ID?: string; WEBAUTHN_ORIGINS?: string }): PasskeyConfig {
  const off: PasskeyConfig = { enabled: false, rpId: "", rpName: "AssetTap", origins: [] };
  if (!env.STAFF_PASSKEYS_ENABLED) return off;
  try {
    const app = new URL(env.APP_URL);
    const rpId = (env.WEBAUTHN_RP_ID ?? app.hostname).trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(rpId)) return off;
    const origins = (env.WEBAUTHN_ORIGINS ? env.WEBAUTHN_ORIGINS.split(",") : [app.origin]).map((o) => o.trim()).filter(Boolean).map((o) => new URL(o).origin);
    if (origins.length === 0 || origins.length > 8) return off;
    for (const o of origins) {
      const u = new URL(o);
      const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
      if (u.protocol !== "https:" && !local) return off;
      if (u.hostname !== rpId && !u.hostname.endsWith(`.${rpId}`)) return off;
    }
    return { enabled: true, rpId, rpName: "AssetTap", origins };
  } catch {
    return off;
  }
}

// ----------------------------------------------------------------------------------------------- input from the browser (size-capped)

const b64 = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_-]+$/);
const smallJson = z.record(z.string(), z.unknown()).default({}).refine((v) => JSON.stringify(v).length <= 4096, "too large");

export const registrationResponseSchema = z.object({
  id: b64(1024),
  rawId: b64(1024),
  response: z.object({
    clientDataJSON: b64(4096),
    attestationObject: b64(16384),
    authenticatorData: b64(4096).optional(),
    transports: z.array(z.string().max(20)).max(8).optional(),
    publicKeyAlgorithm: z.number().int().optional(),
    publicKey: b64(2048).optional(),
  }),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: smallJson,
  type: z.literal("public-key"),
});

export const authenticationResponseSchema = z.object({
  id: b64(1024),
  rawId: b64(1024),
  response: z.object({
    clientDataJSON: b64(4096),
    authenticatorData: b64(4096),
    signature: b64(2048),
    userHandle: z.string().max(256).regex(/^[A-Za-z0-9_-]*$/).optional(),
  }),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: smallJson,
  type: z.literal("public-key"),
});

export const passkeySessionSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const passkeyLabelSchema = z.string().max(80).optional();
const uuid = z.string().uuid();

// ----------------------------------------------------------------------------------------------- helpers

const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const KNOWN_TRANSPORTS = new Set(["ble", "hybrid", "internal", "nfc", "usb", "smart-card", "cable"]);

async function call<T>(deps: PasskeyDeps, fn: string, args: Record<string, unknown>): Promise<(T & { ok: boolean; code?: string; message?: string }) | Failure> {
  try {
    const { data, error } = await deps.rpc(fn, args);
    if (error || !data || typeof data !== "object") {
      logServerError(`${fn}_failed`, error);
      return SERVER;
    }
    return data as T & { ok: boolean; code?: string; message?: string };
  } catch (e) {
    logServerError(`${fn}_threw`, e);
    return SERVER;
  }
}
const failureOf = (r: { ok: boolean; code?: string; message?: string }): Failure =>
  ({ ok: false, code: r.code ?? "server_error", message: r.message ?? SERVER.message });

// ----------------------------------------------------------------------------------------------- registration (needs Employee ID + PIN)

export interface RegisterOptionsOut { options: PublicKeyCredentialCreationOptionsJSON; challengeId: string }

/** Step 1 of adding a passkey. The person proves who they are with Employee ID + PIN first; never with a passkey session. */
export async function passkeyRegisterOptions(deps: PasskeyDeps, input: { qrToken: string; orgId: string; employeeRef: string; pin: string; source: string }): Promise<Result<RegisterOptionsOut>> {
  if (!deps.config.enabled) return UNAVAILABLE;
  const challenge = token();
  const r = await call<{ challenge_id: string; user_handle: string; user_name: string; display_name: string; exclude: string[] }>(deps, "passkey_register_begin", {
    p_qr_token: input.qrToken,
    p_employee_ref: input.employeeRef,
    p_pin_hash: hashSignIn(deps.pepper, input.orgId, input.employeeRef, input.pin),
    p_source_key: input.source,
    p_challenge: challenge,
    p_user_handle: token(),
  });
  if (!r.ok) return failureOf(r);
  const options = await generateRegistrationOptions({
    rpName: deps.config.rpName,
    rpID: deps.config.rpId,
    userName: r.user_name,
    userDisplayName: r.display_name,
    userID: Buffer.from(r.user_handle, "base64url"),
    challenge: Buffer.from(challenge, "base64url"),
    timeout: 120_000,
    attestationType: "none",
    excludeCredentials: r.exclude.map((id) => ({ id })),
    // A discoverable credential that the phone unlocks with the person's fingerprint, face or screen lock.
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    // Only methods whose signatures fit the sign-in check (2,048 characters). The library's default list can add a post-quantum method (ML-DSA)
    // whose signatures are about 3,200 characters: such a passkey would register but could never sign in.
    supportedAlgorithmIDs: PASSKEY_ALGORITHMS,
  });
  return { ok: true, options, challengeId: r.challenge_id };
}

/** Step 2: check what the phone made and store ONLY its public credential. The challenge is burned first, so a failure cannot be retried. */
export async function passkeyRegisterVerify(deps: PasskeyDeps, input: { qrToken: string; challengeId: string; response: unknown; label?: string; source: string }): Promise<Result<{ passkey: { id: string; label: string; created_at: string; device_type: string | null; backed_up: boolean } }>> {
  if (!deps.config.enabled) return UNAVAILABLE;
  const parsed = registrationResponseSchema.safeParse(input.response);
  const id = uuid.safeParse(input.challengeId);
  if (!parsed.success || !id.success) return BAD;
  const taken = await call<{ challenge: string }>(deps, "passkey_challenge_take", { p_challenge_id: id.data, p_purpose: "register", p_qr_token: input.qrToken, p_source_key: input.source });
  if (!taken.ok) return failureOf(taken);
  let info;
  try {
    const v = await verifyRegistrationResponse({
      response: parsed.data as unknown as RegistrationResponseJSON,
      expectedChallenge: taken.challenge,
      expectedOrigin: deps.config.origins,
      expectedRPID: deps.config.rpId,
      requireUserVerification: true,
    });
    if (!v.verified || !v.registrationInfo) return { ok: false, code: "passkey_failed", message: "That didn't work. Please try again." };
    info = v.registrationInfo;
  } catch (e) {
    logServerError("passkey_register_verify_rejected", e);
    return { ok: false, code: "passkey_failed", message: "That didn't work. Please try again." };
  }
  const transports = (info.credential.transports ?? parsed.data.response.transports ?? []).filter((t) => KNOWN_TRANSPORTS.has(t)).slice(0, 8);
  const done = await call<{ passkey: { id: string; label: string; created_at: string; device_type: string | null; backed_up: boolean } }>(deps, "passkey_register_finish", {
    p_challenge_id: id.data,
    p_credential_id: info.credential.id,
    p_public_key: Buffer.from(info.credential.publicKey).toString("base64url"),
    p_sign_count: info.credential.counter,
    p_transports: transports,
    p_device_type: info.credentialDeviceType,
    p_backed_up: info.credentialBackedUp,
    p_label: input.label ?? null,
  });
  if (!done.ok) return failureOf(done);
  return { ok: true, passkey: done.passkey };
}

// ----------------------------------------------------------------------------------------------- sign in (on a scanned label)

export interface SignInOptionsOut { options: PublicKeyCredentialRequestOptionsJSON; challengeId: string; facilityName: string }

/** Step 1: the person scanned a label. We hold a one-time challenge for that label. */
export async function passkeySignInOptions(deps: PasskeyDeps, input: { qrToken: string; source: string }): Promise<Result<SignInOptionsOut>> {
  if (!deps.config.enabled) return UNAVAILABLE;
  const challenge = token();
  const r = await call<{ challenge_id: string; facility_name: string }>(deps, "passkey_signin_begin", { p_qr_token: input.qrToken, p_source_key: input.source, p_challenge: challenge });
  if (!r.ok) return failureOf(r);
  const options = await generateAuthenticationOptions({
    rpID: deps.config.rpId,
    challenge: Buffer.from(challenge, "base64url"),
    timeout: 120_000,
    userVerification: "required",
    // No allow-list: the phone offers the passkey it holds for this site, so nothing about who has passkeys is revealed.
  });
  return { ok: true, options, challengeId: r.challenge_id, facilityName: r.facility_name };
}

export interface SignInOut { session: string; expiresAt: string; staffName: string; facilityName: string; timezone: string }

/** Step 2: check the phone's signed answer. On success the person gets a 10-minute session for THIS label only. */
export async function passkeySignInVerify(deps: PasskeyDeps, input: { qrToken: string; challengeId: string; response: unknown; source: string }): Promise<Result<SignInOut>> {
  if (!deps.config.enabled) return UNAVAILABLE;
  const parsed = authenticationResponseSchema.safeParse(input.response);
  const id = uuid.safeParse(input.challengeId);
  if (!parsed.success || !id.success) return BAD;
  const found = await call<{ passkey_id: string; challenge: string; public_key: string; sign_count: number; transports: string[]; user_handle: string }>(deps, "passkey_signin_credential", {
    p_challenge_id: id.data, p_qr_token: input.qrToken, p_credential_id: parsed.data.id, p_source_key: input.source,
  });
  if (!found.ok) return failureOf(found);
  const fail = async () => {
    await call(deps, "passkey_signin_failed", { p_challenge_id: id.data, p_passkey_id: found.passkey_id, p_source_key: input.source, p_counter_anomaly: false });
    return FAILED;
  };
  // A credential found by id must also name the person it was made for. Phones return this for passkeys they hold.
  if (parsed.data.response.userHandle !== found.user_handle) return fail();
  let verified: { verified: boolean; authenticationInfo: { newCounter: number; userVerified: boolean } };
  try {
    verified = await verifyAuthenticationResponse({
      response: parsed.data as unknown as AuthenticationResponseJSON,
      expectedChallenge: found.challenge,
      expectedOrigin: deps.config.origins,
      expectedRPID: deps.config.rpId,
      // The library's own counter check is skipped (0 disables it) so the database is the single place that judges the counter: it rejects a counter
      // that does not move forward AND switches the credential off, which the library cannot do. The signature is still fully verified first, so
      // nobody without the private key can trigger that.
      credential: { id: parsed.data.id, publicKey: Buffer.from(found.public_key, "base64url"), counter: 0, transports: found.transports as never },
      requireUserVerification: true,
    });
  } catch (e) {
    logServerError("passkey_signin_verify_rejected", e);
    return fail();
  }
  if (!verified.verified) return fail();
  const session = token();
  const done = await call<{ expires_at: string; staff_name: string; facility_name: string; timezone: string }>(deps, "passkey_signin_finish", {
    p_challenge_id: id.data,
    p_passkey_id: found.passkey_id,
    p_new_sign_count: verified.authenticationInfo.newCounter,
    p_user_verified: verified.authenticationInfo.userVerified,
    p_session_hash: sha256Hex(session),
    p_source_key: input.source,
  });
  if (!done.ok) return failureOf(done);
  return { ok: true, session, expiresAt: done.expires_at, staffName: done.staff_name, facilityName: done.facility_name, timezone: done.timezone };
}

// ----------------------------------------------------------------------------------------------- using a session, and a person's own passkeys

/** Runs the same collect/return/etc. a PIN sign-in would, for the person behind a passkey session. */
export async function passkeyPerformAction(deps: PasskeyDeps, input: { session: string; qrToken: string; action: string; idempotencyKey: string; source: string; note?: string; toRef?: string; shiftChoice?: string }): Promise<StaffActionResult> {
  if (!deps.config.enabled) return UNAVAILABLE;
  if (!passkeySessionSchema.safeParse(input.session).success) return { ok: false, code: "session_expired", message: "Your passkey sign-in has ended. Please sign in again." };
  const r = await call<StaffActionResult>(deps, "passkey_perform_asset_action", {
    p_session_hash: sha256Hex(input.session), p_qr_token: input.qrToken, p_action: input.action, p_idempotency_key: input.idempotencyKey,
    p_source_key: input.source, p_note: input.note ?? null, p_to_ref: input.toRef ?? null, p_shift_choice: input.shiftChoice ?? null,
  });
  const out = r as StaffActionResult & { org_id?: string; employee_ref?: string };
  // The database hands the server the private pieces for a successful lookup; only the opaque reference goes on to the browser.
  if (input.action === "lookup" && out.ok && out.org_id && out.employee_ref) out.staff_ref = hashStaffRef(deps.pepper, out.org_id, out.employee_ref);
  delete out.org_id;
  delete out.employee_ref;
  return out;
}

export interface OwnPasskey { id: string; label: string; created_at: string; last_used_at: string | null; device_type: string | null; backed_up: boolean }
/** Who is asking: Employee ID + PIN, or an unexpired passkey session. */
export type Who = { session: string } | { orgId: string; employeeRef: string; pin: string };

function whoArgs(deps: PasskeyDeps, who: Who): { args: Record<string, unknown> } | { failure: Failure } {
  if ("session" in who) {
    if (!passkeySessionSchema.safeParse(who.session).success) return { failure: { ok: false, code: "session_expired", message: "Your passkey sign-in has ended. Please sign in again." } };
    return { args: { p_employee_ref: null, p_pin_hash: null, p_session_hash: sha256Hex(who.session) } };
  }
  return { args: { p_employee_ref: who.employeeRef, p_pin_hash: hashSignIn(deps.pepper, who.orgId, who.employeeRef, who.pin), p_session_hash: null } };
}

export async function passkeyListOwn(deps: PasskeyDeps, input: { qrToken: string; who: Who; source: string }): Promise<Result<{ passkeys: OwnPasskey[] }>> {
  if (!deps.config.enabled) return UNAVAILABLE;
  const w = whoArgs(deps, input.who);
  if ("failure" in w) return w.failure;
  const r = await call<{ passkeys: OwnPasskey[] }>(deps, "passkey_list_own", { p_qr_token: input.qrToken, ...w.args, p_source_key: input.source });
  return r.ok ? { ok: true, passkeys: r.passkeys } : failureOf(r);
}

/** Remove one of the person's own passkeys (a lost or replaced phone), or all of them when no id is given. */
export async function passkeyRevokeOwn(deps: PasskeyDeps, input: { qrToken: string; who: Who; source: string; passkeyId?: string }): Promise<Result<{ revoked: number }>> {
  if (!deps.config.enabled) return UNAVAILABLE;
  if (input.passkeyId !== undefined && !uuid.safeParse(input.passkeyId).success) return BAD;
  const w = whoArgs(deps, input.who);
  if ("failure" in w) return w.failure;
  const r = await call<{ revoked: number }>(deps, "passkey_revoke_own", { p_qr_token: input.qrToken, ...w.args, p_source_key: input.source, p_passkey_id: input.passkeyId ?? null });
  return r.ok ? { ok: true, revoked: r.revoked } : failureOf(r);
}
