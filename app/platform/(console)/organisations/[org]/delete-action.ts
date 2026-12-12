"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { customerDeleteEnabled, drainStorageCleanup, type DeletePreview } from "@/lib/org-delete";
import { logServerError } from "@/lib/log";
import { platformCan, requirePlatform } from "@/lib/platform";

type State = { error: string } | null;
const ORG = z.string().uuid();
const NAME = z.string().min(1).max(200);

/** What the organisation page needs to decide whether to show the Delete customer button (and why not). Owner only. */
export async function deleteBlockedReason(org: string): Promise<string | undefined> {
  if (!customerDeleteEnabled()) return "Deleting a customer is switched off in this environment.";
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_org_delete_preview", { p_org: org });
  if (error || !data) return "Could not check this customer. Please try again.";
  return (data as { blocked_reason: string | null }).blocked_reason ?? undefined;
}

/**
 * Deletes one customer and everything it owns. Bind the organisation id: `deleteCustomerAction.bind(null, org)`.
 * Platform OWNER only, fresh authenticator code, exact organisation name, no live subscription, switched on per environment.
 * The browser sends only the typed name; the id is bound on the server and re-validated; billing and name are re-read from the database.
 */
export async function deleteCustomerAction(org: string, _prev: State, formData: FormData): Promise<State> {
  const id = ORG.safeParse(org);
  if (!id.success) redirect("/platform/customers");
  if (!customerDeleteEnabled()) return { error: "Deleting a customer is switched off in this environment." };
  const typed = NAME.safeParse(formData.get("confirmationName"));
  if (!typed.success) return { error: "Type the customer's exact name to confirm." };
  const { supabase, me } = await requirePlatform("owner");
  if (!platformCan(me, "owner")) return { error: "Only the platform owner can delete a customer." };
  if (me.recent_code !== true) redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(`/platform/organisations/${id.data}`)}`);

  const pre = await supabase.rpc("platform_org_delete_preview", { p_org: id.data });
  if (pre.error || !pre.data) { logServerError("org_delete_preview_failed", pre.error); return { error: "Could not check this customer. Please try again." }; }
  const p = pre.data as { name: string; blocked_reason: string | null; evidence_paths: string[] };
  const preview: DeletePreview = { name: p.name, blockedReason: p.blocked_reason, evidencePaths: p.evidence_paths ?? [] };
  if (preview.blockedReason) return { error: preview.blockedReason };
  if (typed.data !== preview.name) return { error: "That name does not match. Type the customer's exact name." };

  const del = await supabase.rpc("platform_org_delete", { p_org: id.data, p_confirm_name: typed.data });
  if (del.error) {
    if (/authenticator code again/i.test(del.error.message)) redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(`/platform/organisations/${id.data}`)}`);
    if (/switched off/i.test(del.error.message)) return { error: "Deleting a customer is switched off in this environment." };
    if (/Cancel the subscription/.test(del.error.message)) return { error: "This customer has a live subscription. Cancel it first." };
    if (/does not match/.test(del.error.message)) return { error: "That name does not match. Type the customer's exact name." };
    logServerError("org_delete_failed", del.error);
    return { error: "Something went wrong and nothing was deleted. Please try again." };
  }
  // The photo files were queued inside the delete itself, so none can be lost. Remove what we can now; anything left is retried by the daily job.
  let waiting = 0;
  try { waiting = (await drainStorageCleanup(500)).pending; } catch (e) { logServerError("org_delete_cleanup_failed", e); waiting = preview.evidencePaths.length; }
  const ok = waiting > 0 ? `Customer deleted. ${waiting} inspection photo file(s) are queued for removal and will be retried automatically each day.` : "Customer deleted.";
  redirect(`/platform/customers?ok=${encodeURIComponent(ok)}`);
}
