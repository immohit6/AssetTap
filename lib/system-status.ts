import "server-only";
/**
 * Emergency switches as the web server sees them. Read with the server key and cached for a few seconds. If the database cannot be reached the page keeps
 * the last value it saw (so a switch the owner turned on stays on) and, with no earlier value, behaves normally (fail open: returns and history must keep working).
 * After a failed read it does not try again for FAIL_BACKOFF_MS, so an outage never adds a 1.5 second wait to every request.
 */
export interface SystemStatus { maintenance: boolean; registrations_paused: boolean; optional_features_off: boolean }
const OFF: SystemStatus = { maintenance: false, registrations_paused: false, optional_features_off: false };
const TTL_MS = 10_000;
export const FAIL_BACKOFF_MS = 5_000;
let failedAt: number | undefined;
let cached: { at: number; value: SystemStatus } | undefined;

export function parseStatus(v: unknown): SystemStatus {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { maintenance: o.maintenance === true, registrations_paused: o.registrations_paused === true, optional_features_off: o.optional_features_off === true };
}

export async function systemStatus(now = Date.now()): Promise<SystemStatus> {
  if (cached && now - cached.at < TTL_MS) return cached.value;
  if (failedAt !== undefined && now - failedAt < FAIL_BACKOFF_MS) return cached?.value ?? OFF;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL; const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return OFF;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/system_status`, { method: "POST", headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(1500), cache: "no-store" });
    if (!res.ok) { failedAt = now; return cached?.value ?? OFF; }
    const value = parseStatus(await res.json());
    cached = { at: now, value }; failedAt = undefined;
    return value;
  } catch { failedAt = now; return cached?.value ?? OFF; }
}
export const resetSystemStatusCache = () => { cached = undefined; failedAt = undefined; };
