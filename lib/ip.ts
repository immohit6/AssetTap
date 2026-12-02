/**
 * Client address for rate limiting. Uses the RIGHT-most x-forwarded-for entry, which is the one added by the
 * nearest trusted proxy (the left-most entries are client-controlled and trivially spoofed). If a deployment
 * has several proxies this makes users share a bucket (safe) instead of letting attackers pick their own.
 */
export function clientIpFromHeaders(get: (name: string) => string | null): string | null {
  const parts = (get("x-forwarded-for") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  const last = parts[parts.length - 1];
  if (last) return last.slice(0, 64);
  return get("x-real-ip")?.trim().slice(0, 64) || null;
}
