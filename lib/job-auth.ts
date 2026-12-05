import { timingSafeEqual } from "node:crypto";

/** True only for `Authorization: Bearer <secret>` with the exact secret, compared in constant time. No secret configured means no access. */
export function verifyBearer(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 32 || !header) return false;
  const m = /^Bearer (.+)$/.exec(header);
  if (!m) return false;
  const a = Buffer.from(m[1]!);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
