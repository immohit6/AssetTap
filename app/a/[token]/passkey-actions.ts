"use server";
import { z } from "zod";
import { requestSourceKey } from "@/lib/staff-api";
import { passkeyConfigNow, passkeyDeps } from "@/lib/staff-passkeys-server";
import {
  passkeyLabelSchema, passkeyListOwn, passkeyRegisterOptions, passkeyRegisterVerify, passkeyRevokeOwn, passkeySessionSchema,
  passkeySignInOptions, passkeySignInVerify, type OwnPasskey, type RegisterOptionsOut, type Result, type SignInOptionsOut, type SignInOut, type Who,
} from "@/lib/staff-passkeys";
import { employeeRefSchema, pinSchema, qrTokenSchema } from "@/lib/validators";
import { getAssetInfo } from "./actions";

/**
 * Server actions for staff passkeys on a label page. Every one returns { ok: true, ... } or { ok: false, code, message } with a message that is
 * safe to show as it is. Nothing here trusts the browser for an organisation or facility: both come from the label, looked up on the server.
 * The contract for the screens is in docs/TEAM_HANDOFF.md.
 */

const BAD = { ok: false as const, code: "bad_request", message: "Please check your Employee ID and PIN and try again." };
const LABEL_BAD = { ok: false as const, code: "label_invalid", message: "This label is no longer valid. Ask a manager for a new one." };

/** Whether this site offers passkeys at all (feature switch and a safe https address). Lets the screen hide the option. No sign-in needed. */
export async function passkeyAvailability(token: string): Promise<{ enabled: boolean }> {
  if (!qrTokenSchema.safeParse(token).success) return { enabled: false };
  return { enabled: passkeyConfigNow().enabled };
}

const registerOptionsSchema = z.object({ token: qrTokenSchema, employeeRef: employeeRefSchema, pin: pinSchema });

/** Add a passkey, step 1. Needs Employee ID + PIN (a passkey sign-in cannot add another passkey). */
export async function passkeyRegisterOptionsAction(raw: unknown): Promise<Result<RegisterOptionsOut>> {
  const p = registerOptionsSchema.safeParse(raw);
  if (!p.success) return BAD;
  const info = await getAssetInfo(p.data.token);
  if (!info.ok || !info.org_id) return LABEL_BAD;
  return passkeyRegisterOptions(passkeyDeps(), { qrToken: p.data.token, orgId: info.org_id, employeeRef: p.data.employeeRef, pin: p.data.pin, source: await requestSourceKey() });
}

const registerVerifySchema = z.object({ token: qrTokenSchema, challengeId: z.string().uuid(), response: z.unknown(), label: passkeyLabelSchema });

/** Add a passkey, step 2: send back what the phone made. Only its public credential is stored. */
export async function passkeyRegisterVerifyAction(raw: unknown) {
  const p = registerVerifySchema.safeParse(raw);
  if (!p.success) return BAD;
  return passkeyRegisterVerify(passkeyDeps(), { qrToken: p.data.token, challengeId: p.data.challengeId, response: p.data.response, label: p.data.label, source: await requestSourceKey() });
}

const signInOptionsSchema = z.object({ token: qrTokenSchema });

/** Sign in with a passkey, step 1: on opening a label page. */
export async function passkeySignInOptionsAction(raw: unknown): Promise<Result<SignInOptionsOut>> {
  const p = signInOptionsSchema.safeParse(raw);
  if (!p.success) return LABEL_BAD;
  return passkeySignInOptions(passkeyDeps(), { qrToken: p.data.token, source: await requestSourceKey() });
}

const signInVerifySchema = z.object({ token: qrTokenSchema, challengeId: z.string().uuid(), response: z.unknown() });

/** Sign in with a passkey, step 2. Returns a session for this label only (about 10 minutes); keep it in memory and pass it to assetAction. */
export async function passkeySignInVerifyAction(raw: unknown): Promise<Result<SignInOut>> {
  const p = signInVerifySchema.safeParse(raw);
  if (!p.success) return BAD;
  return passkeySignInVerify(passkeyDeps(), { qrToken: p.data.token, challengeId: p.data.challengeId, response: p.data.response, source: await requestSourceKey() });
}

const ownSchema = z.object({
  token: qrTokenSchema,
  passkeySession: passkeySessionSchema.optional(),
  employeeRef: employeeRefSchema.optional(),
  pin: pinSchema.optional(),
  passkeyId: z.string().uuid().optional(),
}).refine((v) => (v.passkeySession !== undefined ? v.employeeRef === undefined && v.pin === undefined : v.employeeRef !== undefined && v.pin !== undefined));

async function whoFrom(p: z.infer<typeof ownSchema>): Promise<Who | null> {
  if (p.passkeySession) return { session: p.passkeySession };
  const info = await getAssetInfo(p.token);
  if (!info.ok || !info.org_id || !p.employeeRef || !p.pin) return null;
  return { orgId: info.org_id, employeeRef: p.employeeRef, pin: p.pin };
}

/** The signed-in person's own passkeys (labels and dates only). */
export async function passkeyListAction(raw: unknown): Promise<Result<{ passkeys: OwnPasskey[] }>> {
  const p = ownSchema.safeParse(raw);
  if (!p.success) return BAD;
  const who = await whoFrom(p.data);
  if (!who) return LABEL_BAD;
  return passkeyListOwn(passkeyDeps(), { qrToken: p.data.token, who, source: await requestSourceKey() });
}

/** Remove one of their own passkeys (a lost or replaced phone), or all of them when no passkeyId is given. */
export async function passkeyRevokeAction(raw: unknown): Promise<Result<{ revoked: number }>> {
  const p = ownSchema.safeParse(raw);
  if (!p.success) return BAD;
  const who = await whoFrom(p.data);
  if (!who) return LABEL_BAD;
  return passkeyRevokeOwn(passkeyDeps(), { qrToken: p.data.token, who, source: await requestSourceKey(), passkeyId: p.data.passkeyId });
}
