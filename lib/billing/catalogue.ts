import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import type { Interval, PlanKey } from "@/lib/billing/plans";

interface CataloguePlan { key: string; name: string; monthly_cents: number; annual_cents: number; setup_fee_cents?: number; active_assets_per_facility: number | null }
interface Catalogue { trial_days: number; plans: CataloguePlan[] }

export async function loadCatalogue(): Promise<Catalogue | null> {
  try {
    const { data, error } = await adminClient().rpc("get_plan_catalogue");
    return error || !data ? null : (data as Catalogue);
  } catch { return null; }
}

/**
 * Is this plan on sale right now? true: listed on the website (switched on and priced). false: switched off or not published.
 * null: the list could not be read, so nobody can start a NEW purchase of it (customers already on a plan are never affected by this).
 */
export async function planOnSale(plan: string): Promise<boolean | null> {
  const c = await loadCatalogue();
  return c ? c.plans.some((p) => p.key === plan) : null;
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** One plain sentence about the chosen plan, taken from the catalogue (never hard-coded). Null when the catalogue cannot be read. */
export async function planSummary(plan: PlanKey, interval: Interval): Promise<string | null> {
  const c = await loadCatalogue();
  const p = c?.plans.find((x) => x.key === plan);
  if (!c || !p) return null;
  const price = interval === "annual" ? `${dollars(p.annual_cents)} a year` : `${dollars(p.monthly_cents)} a month`;
  return `You chose ${p.name}: ${price} per facility, up to ${p.active_assets_per_facility ?? "unlimited"} active items, unlimited staff. You pay securely online before your account opens.`;
}
