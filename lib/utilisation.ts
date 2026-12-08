import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { zonedDayEndUtc, zonedDayStartUtc } from "@/lib/time";

export interface UtilisationReport {
  timezone: string;
  by_asset: { asset_id: string; name: string; category: string; status: string; collections: number; hours_out: number; last_collected_at: string | null }[];
  by_day: { day: string; collections: number; hours_out: number }[];
  by_shift: { shift: string; collections: number }[];
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => { const t = Date.parse(`${d}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; });   // real calendar dates only (not 31 Feb)
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** `from` and `to` are local calendar dates (inclusive). Defaults to the last 30 days; bad input falls back to that too. */
export function parseReportRange(raw: Record<string, string | string[] | undefined>, timezone: string, now = new Date()) {
  const one = (k: string) => { const v = raw[k]; return Array.isArray(v) ? v[0] : v; };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const back = (from: string, days: number) => iso(new Date(Date.parse(`${from}T00:00:00Z`) - days * 86_400_000));
  const to = dateSchema.safeParse(one("to")).success ? one("to")! : today;
  let from = dateSchema.safeParse(one("from")).success ? one("from")! : back(to, 29);
  if (from > to || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 399 * 86_400_000) from = back(to, 29);
  return { from, to, fromUtc: zonedDayStartUtc(from, timezone), toUtc: zonedDayEndUtc(to, timezone) };
}

export async function loadUtilisation(supabase: SupabaseClient, facilityId: string, range: { fromUtc: Date; toUtc: Date }) {
  const { data, error } = await supabase.rpc("utilisation_report", { p_facility_id: facilityId, p_from: range.fromUtc.toISOString(), p_to: range.toUtc.toISOString() });
  return { report: (data ?? null) as UtilisationReport | null, error };
}

/** Totals per category, busiest first, worked out from the per-item rows. */
export function byCategory(rows: UtilisationReport["by_asset"]) {
  const m = new Map<string, { category: string; items: number; collections: number; hours_out: number }>();
  for (const r of rows) {
    const key = r.category || "No category";
    const e = m.get(key) ?? { category: key, items: 0, collections: 0, hours_out: 0 };
    e.items += 1; e.collections += r.collections; e.hours_out = Math.round((e.hours_out + Number(r.hours_out)) * 100) / 100;
    m.set(key, e);
  }
  return [...m.values()].sort((a, b) => b.hours_out - a.hours_out || a.category.localeCompare(b.category));
}

export const idleItems = (rows: UtilisationReport["by_asset"]) => rows.filter((r) => r.collections === 0 && Number(r.hours_out) === 0 && r.status !== "missing");

/** Quick date presets for the report screens, in the facility's own time zone. "today" is the facility's local date (YYYY-MM-DD). */
export function reportPresets(today: string) {
  const back = (days: number) => iso(new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000));
  return [
    { label: "Last 7 days", from: back(6), to: today },
    { label: "Last 30 days", from: back(29), to: today },
    { label: "Last 90 days", from: back(89), to: today },
    { label: "This month", from: `${today.slice(0, 7)}-01`, to: today },
  ];
}

/** The facility's local date today, YYYY-MM-DD. */
export function localToday(timezone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
