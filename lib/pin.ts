import { createHmac, randomInt } from "node:crypto";

import { normaliseBadge, normaliseEmployeeRef, normaliseSetupCode, PIN_REGEX, SETUP_CODE_ALPHABET, SETUP_CODE_LENGTH } from "./pin-format";

export { PIN_REGEX, normaliseSetupCode };
const MIN_PEPPER_LENGTH = 16;
/** Bump when the pepper is rotated; stored beside every PIN so rotation can be gradual. */
export const CURRENT_PEPPER_VERSION = 1;

function mac(pepper: string, domain: string, orgId: string, employeeRef: string, secret: string): string {
  if (pepper.length < MIN_PEPPER_LENGTH) throw new Error(`The PIN pepper must be at least ${MIN_PEPPER_LENGTH} characters`);
  if (!orgId) throw new Error("orgId is required");
  const ref = normaliseEmployeeRef(employeeRef);
  if (!ref) throw new Error("Invalid Employee ID");
  return createHmac("sha256", pepper).update(`${domain}:v${CURRENT_PEPPER_VERSION}:${orgId}:${ref}:${secret}`).digest("hex");
}

/**
 * Hash of a person's PIN: HMAC-SHA256(pepper, "pin:v1:<org>:<employee id>:<pin>"). Bound to the person, so two people
 * with the same PIN have different hashes, and a leaked database alone cannot be brute-forced back to PINs.
 */
export function hashSignIn(pepper: string, orgId: string, employeeRef: string, pin: string): string {
  if (!PIN_REGEX.test(pin)) throw new Error("PIN must be exactly 6 digits");
  return mac(pepper, "pin", orgId, employeeRef, pin);
}

/** Hash of a one-time setup code. A different domain from PINs, so a code can never double as a PIN hash. */
export function hashSetupCode(pepper: string, orgId: string, employeeRef: string, code: string): string {
  const clean = normaliseSetupCode(code);
  if (clean.length !== SETUP_CODE_LENGTH) throw new Error("Invalid setup code");
  return mac(pepper, "setup", orgId, employeeRef, clean);
}

/**
 * Hash of a badge number: HMAC-SHA256(pepper, "badge:v1:<org>:<badge>"). The badge number itself is never stored. A different
 * domain from PINs and setup codes, so one can never stand in for another. Bound to the organisation, so the same card in two
 * organisations has two different hashes.
 */
export function hashBadge(pepper: string, orgId: string, badge: string): string {
  if (pepper.length < MIN_PEPPER_LENGTH) throw new Error(`The PIN pepper must be at least ${MIN_PEPPER_LENGTH} characters`);
  if (!orgId) throw new Error("orgId is required");
  const clean = normaliseBadge(badge);
  if (!clean) throw new Error("Invalid badge");
  return createHmac("sha256", pepper).update(`badge:v${CURRENT_PEPPER_VERSION}:${orgId}:${clean}`).digest("hex");
}

/**
 * An opaque, stable reference to one member of staff, for restoring a half-finished screen (for example a fault note) after the same person
 * signs in again, by PIN or by passkey. HMAC of the organisation and Employee ID under a different domain from PINs and badges, so it
 * cannot stand in for either and does not reveal the Employee ID. It is a label only and grants nothing.
 */
export function hashStaffRef(pepper: string, orgId: string, employeeRef: string): string {
  return mac(pepper, "staffref", orgId, employeeRef, "").slice(0, 32);
}

/** Random one-time code from an alphabet without look-alike characters (no 0/O, 1/I/L). About 40 bits. */
export function generateSetupCode(): string {
  let out = "";
  for (let i = 0; i < SETUP_CODE_LENGTH; i++) out += SETUP_CODE_ALPHABET[randomInt(0, SETUP_CODE_ALPHABET.length)];
  return out;
}

/** "ABCD-EFGH" for display. */
export const formatSetupCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
