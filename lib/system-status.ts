import "server-only";
/** Emergency switches as the web server sees them. Read with the server key, cached for a few seconds, and fail open: if the database cannot be reached the site behaves normally. */
export interface SystemStatus { maintenance: boolean; registrations_paused: boolean; optional_features_off: boolean }
const OFF: SystemStatus = { maintenance: false, registrations_paused: false, optional_features_off: false };
const TTL_MS = 10_000;
let cached: { at: number; value: SystemStatus } | undefined;

export function parseStatus(v: unknown): SystemStatus {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { maintenance: o.maintenance === true, registrations_paused: o.registrations_paused === true, optional_features_off: o.optional_features_off === true };
}

export async function systemStatus(now = Date.now()): Promise<SystemStatus> {
  if (cached && now - cached.at < TTL_MS) return cached.value;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL; const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return OFF;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/system_status`, { method: "POST", headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(1500), cache: "no-store" });
    if (!res.ok) return cached?.value ?? OFF;
    const value = parseStatus(await res.json());
    cached = { at: now, value };
    return value;
  } catch { return cached?.value ?? OFF; }
}
export const resetSystemStatusCache = () => { cached = undefined; };
