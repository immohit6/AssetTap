import "server-only";
import { DEFAULT_PLAN, readIntent } from "@/lib/billing/plans";
import { loadCatalogue } from "@/lib/billing/catalogue";
import { friendlyDbError } from "@/lib/auth";

/** The slice of the Supabase client this needs, so it can be tested without a database. */
export interface RpcClient { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }> }

/**
 * A new customer has chosen a plan and confirmed their email. Create their organisation straight away (placeholder names, nothing
 * unlocked) so they can pay. The plan comes from what they chose on the website, checked again here and in the database; if the owner
 * has since switched that plan off, they start on one that is on sale (they can still change plan before paying).
 */
export async function startPendingOrganisation(supabase: RpcClient, meta: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const intent = readIntent(meta);
  const catalogue = await loadCatalogue();
  if (catalogue && !catalogue.plans.some((p) => p.key === intent.plan)) {
    const next = catalogue.plans.find((p) => p.key === DEFAULT_PLAN) ?? catalogue.plans[0];
    if (next && (next.key === "starter" || next.key === "professional" || next.key === "business")) intent.plan = next.key;
  }
  const { error } = await supabase.rpc("create_pending_organisation", { p_plan: intent.plan, p_interval: intent.interval });
  if (error) {
    // Already has one (a second tab or a page refresh): that is fine, carry on to payment.
    if (/already belong/i.test(error.message)) return { ok: true };
    return { ok: false, error: friendlyDbError(error.message) };
  }
  return { ok: true };
}
