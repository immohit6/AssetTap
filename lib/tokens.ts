import { createHash, randomBytes } from "node:crypto";

/** 256-bit URL-safe random token (kiosk enrolment / device tokens). */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Stable, non-reversible key for rate limiting by network source. Raw IPs are never stored. */
export function sourceKeyFromIp(ip: string | null | undefined): string {
  return `ip:${sha256Hex(ip && ip.length > 0 ? ip : "unknown").slice(0, 32)}`;
}
