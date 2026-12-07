import "server-only";
import { createHash } from "node:crypto";
import { checkPhoto, DHASH_RE } from "@/lib/evidence";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

export const EVIDENCE_BUCKET = "inspection-evidence";
const GENERIC = { ok: false as const, message: "Something went wrong. Please try again." };

/**
 * Saves one photo for an open inspection. The database decides whether the inspection is open and the photo is allowed (count, repeat);
 * the file goes into a private bucket that only the server can reach. If the upload fails, the record is forgotten again.
 */
export async function uploadEvidence(input: { runToken: string; bytes: Uint8Array; dhash: string | null }): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const checked = checkPhoto(input.bytes);
  if (!checked.ok) return checked;
  const dhash = input.dhash && DHASH_RE.test(input.dhash) ? input.dhash : null;
  try {
    const db = adminClient();
    const { data, error } = await db.rpc("inspection_evidence_begin", {
      p_run_token: input.runToken, p_sha256: createHash("sha256").update(input.bytes).digest("hex"), p_dhash: dhash, p_bytes: input.bytes.length,
    });
    if (error || !data) { logServerError("evidence_begin_failed", error); return GENERIC; }
    const r = data as { ok: boolean; id?: string; path?: string; message?: string };
    if (!r.ok || !r.id || !r.path) return { ok: false, message: r.message ?? GENERIC.message };
    const up = await db.storage.from(EVIDENCE_BUCKET).upload(r.path, input.bytes, { contentType: "image/jpeg", upsert: false });
    if (up.error) {
      logServerError("evidence_upload_failed", up.error);
      await db.rpc("inspection_evidence_discard", { p_id: r.id });
      return GENERIC;
    }
    const { error: confirmError } = await db.rpc("inspection_evidence_confirm", { p_id: r.id });
    if (confirmError) { logServerError("evidence_confirm_failed", confirmError); return GENERIC; }
    return { ok: true, id: r.id };
  } catch (e) {
    logServerError("evidence_upload_threw", e);
    return GENERIC;
  }
}

/** Reads one stored photo (the caller has already had the database check that this person may view it). */
export async function readEvidence(path: string): Promise<Uint8Array | null> {
  try {
    const { data, error } = await adminClient().storage.from(EVIDENCE_BUCKET).download(path);
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  } catch (e) {
    logServerError("evidence_read_failed", e);
    return null;
  }
}

/** Deletes photos past their retention date (and uploads that never finished). Files first, then the records are marked, so a failure is retried next time. */
export async function purgeEvidence(now: Date): Promise<{ purged: number }> {
  try {
    const db = adminClient();
    const { data, error } = await db.rpc("evidence_purge_due", { p_now: now.toISOString(), p_limit: 200 });
    if (error || !Array.isArray(data) || data.length === 0) { if (error) logServerError("evidence_purge_list_failed", error); return { purged: 0 }; }
    const rows = data as { id: string; path: string }[];
    const removed = await db.storage.from(EVIDENCE_BUCKET).remove(rows.map((r) => r.path));
    if (removed.error) { logServerError("evidence_purge_remove_failed", removed.error); return { purged: 0 }; }
    const { data: n, error: markError } = await db.rpc("evidence_mark_purged", { p_ids: rows.map((r) => r.id) });
    if (markError) { logServerError("evidence_purge_mark_failed", markError); return { purged: 0 }; }
    return { purged: typeof n === "number" ? n : rows.length };
  } catch (e) {
    logServerError("evidence_purge_threw", e);
    return { purged: 0 };
  }
}
