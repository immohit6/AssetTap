import { createHmac, randomInt } from "node:crypto";

import { CREDENTIAL_REGEX, normaliseCredential, PIN_REGEX } from "./pin-format";

export { PIN_REGEX };
const MIN_PEPPER_LENGTH = 16;

/**
 * HMAC-SHA256(pepper, facility_id + ":" + pin), hex encoded.
 * The pepper is a server-side secret, so a leaked database alone cannot be brute-forced back to PINs.
 */
export function hashPin(pepper: string, facilityId: string, pin: string): string {
  if (pepper.length < MIN_PEPPER_LENGTH) {
    throw new Error(`The PIN pepper must be at least ${MIN_PEPPER_LENGTH} characters`);
  }
  if (!PIN_REGEX.test(pin)) throw new Error("PIN must be exactly 6 digits");
  if (!facilityId) throw new Error("facilityId is required");
  return createHmac("sha256", pepper).update(`${facilityId}:${pin}`).digest("hex");
}

/** Cryptographically random 6-digit PIN (leading zeros kept). */
export function generatePin(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** `count` distinct random PINs (no two the same within one batch). */
export function generateUniquePins(count: number): string[] {
  if (count > 100_000) throw new Error("Too many PINs requested");
  const pins = new Set<string>();
  while (pins.size < count) pins.add(generatePin());
  return [...pins];
}

/**
 * Hash for whatever a staff member types to sign in (6-digit PIN or Employee ID), same formula as hashPin:
 * HMAC-SHA256(pepper, facility_id + ":" + credential). Case-insensitive. For digits it equals hashPin.
 */
export function hashCredential(pepper: string, facilityId: string, credential: string): string {
  if (pepper.length < MIN_PEPPER_LENGTH) throw new Error("The PIN pepper must be at least 16 characters");
  const normal = normaliseCredential(credential);
  if (!CREDENTIAL_REGEX.test(normal)) throw new Error("Invalid sign-in");
  if (!facilityId) throw new Error("facilityId is required");
  return createHmac("sha256", pepper).update(`${facilityId}:${normal}`).digest("hex");
}
