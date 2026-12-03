import type { SupabaseClient } from "@supabase/supabase-js";
import { boardStatuses } from "@/lib/validators";

export const ASSET_PAGE_SIZE = 50;
export interface AssetListParams { q: string; status: (typeof boardStatuses)[number] | null; category: string; page: number }

/** Reads search, status, category and page from the address; anything odd falls back to "no filter, page 1". */
export function parseAssetListParams(raw: Record<string, string | string[] | undefined>): AssetListParams {
  const one = (k: string) => { const v = raw[k]; return (Array.isArray(v) ? v[0] : v) ?? ""; };
  const page = Number.parseInt(one("page"), 10);
  const status = boardStatuses.find((s) => s === one("status")) ?? null;
  // LIKE wildcards and the characters PostgREST filter syntax uses are removed, so a search can never widen or break the filter
  const q = one("q").replace(/[%_\\,()*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return { q, status, category: one("category").slice(0, 60), page: Number.isFinite(page) && page >= 1 && page <= 10_000 ? page : 1 };
}

/** One page of equipment, filtered and counted by the database (never the whole list in memory). */
export async function queryAssetPage(supabase: SupabaseClient, facilityId: string, p: AssetListParams) {
  let q = supabase.from("asset_board")
    .select("id, name, category, short_code, display_status, status", { count: "exact" })
    .eq("facility_id", facilityId)
    .order("name").order("id")
    .range((p.page - 1) * ASSET_PAGE_SIZE, p.page * ASSET_PAGE_SIZE - 1);
  if (p.q) q = q.or(`name.ilike.%${p.q}%,short_code.ilike.%${p.q}%,category.ilike.%${p.q}%`);
  if (p.status) q = q.eq("display_status", p.status);
  if (p.category) q = q.eq("category", p.category);
  const { data, count, error } = await q;
  return { rows: data ?? [], total: count ?? 0, error };
}
