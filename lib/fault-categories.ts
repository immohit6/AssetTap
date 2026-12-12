import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import { logServerError } from "@/lib/log";
import { composeFaultNote, type FaultCategory } from "@/lib/fault-note";

/** The kinds of problem staff can tap, in order. If the list cannot be read, staff simply see none and the free-text note works as before. */
export async function loadFaultCategories(): Promise<FaultCategory[]> {
  try {
    const { data, error } = await adminClient().rpc("fault_categories_active");
    if (error) { logServerError("fault_categories_failed", error); return []; }
    return Array.isArray(data) ? (data as FaultCategory[]).filter((c) => typeof c?.key === "string" && typeof c?.label === "string") : [];
  } catch (e) { logServerError("fault_categories_failed", e); return []; }
}

/**
 * The note to record for a fault. The category's label always comes from the database list (never from the browser). A category that is
 * unknown or has just been switched off is dropped, so reporting a fault is never refused because of it.
 */
export async function noteWithCategory(categoryKey: string | undefined, note: string | undefined, severity?: string): Promise<string | undefined> {
  if (!categoryKey) return composeFaultNote(undefined, note, severity);
  const match = (await loadFaultCategories()).find((c) => c.key === categoryKey);
  return composeFaultNote(match?.label, note, severity);
}
