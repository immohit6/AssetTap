import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { clientIpFromHeaders } from "@/lib/ip";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

/** A hashed throttle key: raw e-mails and addresses never reach the database. */
export const throttleKey = (kind: string, value: string) => `${kind}:${createHash("sha256").update(`assettap-throttle|${kind}|${value}`).digest("hex").slice(0, 40)}`;

export async function requestIp(): Promise<string> {
  const h = await headers();
  return clientIpFromHeaders((n) => h.get(n)) ?? "unknown";
}

/**
 * Counts an attempt against every rule and says whether ALL are still within their limits.
 * If the counter itself is unavailable the request is allowed (Supabase Auth keeps its own limits) and the failure is logged.
 */
export async function withinLimits(rules: { kind: string; value: string; windowSeconds: number; max: number }[]): Promise<boolean> {
  try {
    const results = await Promise.all(rules.map((r) =>
      adminClient().rpc("throttle_hit", { p_key: throttleKey(r.kind, r.value), p_window_seconds: r.windowSeconds, p_max: r.max })));
    for (const r of results) if (r.error) throw r.error;
    return results.every((r) => r.data === true);
  } catch (e) {
    logServerError("throttle_unavailable", e);
    return true;
  }
}
