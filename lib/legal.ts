import "server-only";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

/** What the person still has to accept. `required` is false until the owner has published approved versions. Never throws: an unreadable answer means "cannot confirm". */
export async function legalStatus(userId: string): Promise<{ ok: true; missing: string[]; required: boolean } | { ok: false }> {
  const { data, error } = await adminClient().rpc("legal_status", { p_user: userId });
  if (error) { logServerError("legal_status_failed", error); return { ok: false }; }
  const r = data as { required?: boolean; missing?: string[] } | null;
  return { ok: true, required: r?.required === true, missing: Array.isArray(r?.missing) ? r!.missing! : [] };
}

/** Records acceptance of the versions in force now (the server decides the versions, never the browser). Returns false if it could not be recorded. */
export async function recordLegalAcceptance(userId: string, source: "signup" | "checkout"): Promise<boolean> {
  const { error } = await adminClient().rpc("legal_accept_current", { p_user: userId, p_source: source });
  if (error) { logServerError("legal_accept_failed", error); return false; }
  return true;
}

/** The Terms / Privacy versions in force that customers must accept (empty while nothing requiring acceptance is published). null = could not be read. */
export async function legalCurrent(): Promise<{ terms?: string; privacy?: string } | null> {
  const { data, error } = await adminClient().rpc("legal_current");
  if (error) { logServerError("legal_current_failed", error); return null; }
  const r = (data ?? {}) as Record<string, unknown>;
  const pick = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 40 ? v : undefined);
  return { terms: pick(r.terms), privacy: pick(r.privacy) };
}
