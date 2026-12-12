import "server-only";
import { EVIDENCE_BUCKET } from "@/lib/evidence-storage";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

/** Deleting a customer is switched on per environment (staging only for now). Anything but exactly "1" means off. */
export const customerDeleteEnabled = () => process.env.ALLOW_CUSTOMER_DELETE === "1";

export interface DeletePreview { name: string; blockedReason: string | null; evidencePaths: string[] }

/**
 * Removes the stored files of deleted customers, from the queue the delete itself filled (inside its own database transaction), so nothing
 * is forgotten: a file that cannot be removed now stays queued with its error and is retried by the daily job. Returns how many were
 * removed and how many are still waiting.
 */
export async function drainStorageCleanup(limit = 100): Promise<{ removed: number; pending: number }> {
  const admin = adminClient();
  const { data, error } = await admin.rpc("storage_cleanup_claim", { p_limit: limit });
  if (error) { logServerError("storage_cleanup_claim_failed", error); throw error; }
  const rows = Array.isArray(data) ? (data as { id: number; bucket: string; path: string }[]) : [];
  let removed = 0;
  const byBucket = new Map<string, { id: number; path: string }[]>();
  for (const r of rows) byBucket.set(r.bucket, [...(byBucket.get(r.bucket) ?? []), { id: r.id, path: r.path }]);
  for (const [bucket, items] of byBucket) {
    for (let i = 0; i < items.length; i += 100) {
      const chunk = items.slice(i, i + 100);
      const ids = chunk.map((c) => c.id);
      try {
        const r = await admin.storage.from(bucket).remove(chunk.map((c) => c.path));
        if (r.error) throw r.error;
        await admin.rpc("storage_cleanup_done", { p_ids: ids });
        removed += chunk.length;
      } catch (e) {
        logServerError("storage_cleanup_remove_failed", e);
        await admin.rpc("storage_cleanup_failed", { p_ids: ids, p_error: e instanceof Error ? e.message : typeof (e as { message?: unknown } | null)?.message === "string" ? (e as { message: string }).message : "remove failed" });
      }
    }
  }
  const { data: pending } = await admin.rpc("storage_cleanup_pending");
  return { removed, pending: typeof pending === "number" ? pending : 0 };
}

/**
 * Sign-in accounts of people whose only organisation was deleted are kept 30 days, then removed here. The database only hands over an account
 * that STILL belongs to no organisation and is not platform staff, so a person who has joined another organisation is never removed.
 */
export async function drainRetiredAccounts(limit = 50): Promise<{ removed: number; failed: number }> {
  const admin = adminClient();
  const { data, error } = await admin.rpc("account_retention_due", { p_limit: limit });
  if (error) { logServerError("account_retention_due_failed", error); throw error; }
  let removed = 0, failed = 0;
  for (const row of Array.isArray(data) ? (data as { user_id: string }[]) : []) {
    try {
      const r = await admin.auth.admin.deleteUser(row.user_id);
      if (r.error && !/not found/i.test(r.error.message)) throw r.error;   // already gone counts as done
      await admin.rpc("account_retention_done", { p_user: row.user_id });
      removed++;
    } catch (e) { failed++; logServerError("account_retention_delete_failed", e); }
  }
  return { removed, failed };
}
