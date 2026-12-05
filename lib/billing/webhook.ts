import { createHmac, timingSafeEqual } from "node:crypto";

/** Stripe's published signing scheme: header `t=<unix>,v1=<hex>[,v1=<hex>]`, signature = HMAC-SHA256(secret, `${t}.${rawBody}`). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export type SignatureResult = { ok: true } | { ok: false; reason: "missing" | "malformed" | "too_old" | "mismatch" };

export function verifyStripeSignature(
  rawBody: string, header: string | null, secret: string, nowSeconds: number = Math.floor(Date.now() / 1000),
  tolerance: number = SIGNATURE_TOLERANCE_SECONDS,
): SignatureResult {
  if (!header) return { ok: false, reason: "missing" };
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === "t" && /^\d{1,12}$/.test(v)) timestamp = Number(v);
    else if (k === "v1" && /^[0-9a-f]{64}$/i.test(v)) signatures.push(v.toLowerCase());
  }
  if (timestamp === null || signatures.length === 0) return { ok: false, reason: "malformed" };
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest();
  const match = signatures.some((s) => {
    const given = Buffer.from(s, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!match) return { ok: false, reason: "mismatch" };
  if (Math.abs(nowSeconds - timestamp) > tolerance) return { ok: false, reason: "too_old" };
  return { ok: true };
}

/** For tests and local tools: build a header the same way Stripe does. */
export function signStripePayload(rawBody: string, secret: string, timestamp: number): string {
  return `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}
