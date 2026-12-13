import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { serverEnv } from "@/lib/env";

/**
 * The link in the footer of every promotional email. It carries the person's own id and a signature that only this server can make,
 * so a link cannot be forged for someone else, and it needs no sign-in (a person must be able to unsubscribe from their phone in one tap).
 * The signing key is derived from PIN_PEPPER with its own label, so a link can never be mistaken for anything else the pepper signs.
 * Nothing about the person other than their id is in the link, and the link can only ever TURN OFF promotional email.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const key = () => createHmac("sha256", serverEnv().PIN_PEPPER).update("asset-tap|marketing-unsubscribe|v1").digest();
const sign = (userId: string) => createHmac("sha256", key()).update(userId.toLowerCase()).digest("base64url");

export function unsubscribeToken(userId: string): string {
  if (!UUID.test(userId)) throw new Error("bad_user_id");
  return `${userId.toLowerCase()}.${sign(userId)}`;
}

/** The person's id if the token is genuine, otherwise null. Compares in constant time and never throws on junk input. */
export function verifyUnsubscribeToken(token: unknown): string | null {
  if (typeof token !== "string" || token.length > 120) return null;
  const dot = token.indexOf(".");
  if (dot !== 36) return null;
  const id = token.slice(0, 36), given = token.slice(37);
  if (!UUID.test(id)) return null;
  const want = Buffer.from(sign(id)), have = Buffer.from(given);
  return want.length === have.length && timingSafeEqual(want, have) ? id.toLowerCase() : null;
}

/** The two links a promotional email needs: a page a person can open, and the address mail programs POST to for a one-tap unsubscribe. */
export function unsubscribeUrls(appUrl: string, userId: string): { page: string; oneClick: string } {
  const t = encodeURIComponent(unsubscribeToken(userId));
  const base = appUrl.replace(/\/+$/, "");
  return { page: `${base}/unsubscribe?t=${t}`, oneClick: `${base}/api/unsubscribe?t=${t}` };
}
