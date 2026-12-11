import "server-only";
import { EVIDENCE_BUCKET } from "@/lib/evidence-storage";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

/** Deleting a customer is switched on per environment (staging only for now). Anything but exactly "1" means off. */
export const customerDeleteEnabled = () => process.env.ALLOW_CUSTOMER_DELETE === "1";

export interface DeletePreview { name: string; blockedReason: string | null; evidencePaths: string[] }

/** Removes inspection photo files from the private bucket after the database rows are gone. Returns how many could not be removed. */
export async function removeEvidenceFiles(paths: string[]): Promise<number> {
  let failed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    try {
      const r = await adminClient().storage.from(EVIDENCE_BUCKET).remove(chunk);
      if (r.error) { failed += chunk.length; logServerError("org_delete_files_failed", r.error); }
    } catch (e) { failed += chunk.length; logServerError("org_delete_files_threw", e); }
  }
  return failed;
}
