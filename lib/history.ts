import type { SupabaseClient } from "@supabase/supabase-js";
import { zonedDayEndUtc, zonedDayStartUtc } from "@/lib/time";
import { historyFilterSchema } from "@/lib/validators";

export interface EventRow {
  id: string; type: string; note: string | null; created_at: string; asset_id: string; asset_name: string;
  short_code: string; staff_name: string | null; by_manager: boolean; kiosk_name: string | null;
}

export const TYPE_LABEL: Record<string, string> = {
  created: "Added", updated: "Edited", collected: "Collected", returned: "Returned", fault_reported: "Fault reported",
  fault_resolved: "Fault resolved", retired: "Retired", qr_rotated: "New QR label",
};

export function parseHistoryFilters(raw: Record<string, string | string[] | undefined>) {
  const flat = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  return historyFilterSchema.parse(flat);
}

/** Filters by local calendar dates in the facility's time zone, over the append-only event log. */
export async function queryEvents(
  supabase: SupabaseClient, timezone: string, filters: ReturnType<typeof parseHistoryFilters>, limit: number,
) {
  let q = supabase
    .from("event_log")
    .select("id, type, note, created_at, asset_id, asset_name, short_code, staff_name, by_manager, kiosk_name")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (filters.from) q = q.gte("created_at", zonedDayStartUtc(filters.from, timezone).toISOString());
  if (filters.to) q = q.lt("created_at", zonedDayEndUtc(filters.to, timezone).toISOString());
  if (filters.asset) q = q.eq("asset_id", filters.asset);
  if (filters.staff) q = q.eq("staff_id", filters.staff);
  const { data, error } = await q;
  return { rows: (data ?? []) as EventRow[], error };
}
