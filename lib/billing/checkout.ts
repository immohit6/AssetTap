import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/env";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import type { ApiCode } from "@/lib/billing/api";
import { INTERVALS, SELF_SERVICE_PLANS, type Interval, type PlanKey } from "@/lib/billing/plans";
import { currentBillingMode, resolvePriceId, resolveSetupPriceId } from "@/lib/billing/pricing";
import { createCheckoutSession, createPortalSession, expireCheckoutSession, StripeError } from "@/lib/billing/stripe";

export interface ActivationStatus {
  state: "payment_required" | "pilot" | "processing" | "active" | "past_due_grace" | "past_due_restricted" | "cancelled" | "suspended";
  plan_key: string; plan_name: string; interval: Interval | null; status: string;
  trial_ends_at: string | null; current_period_end: string | null; past_due_since: string | null; grace_ends_at: string | null;
  restricted_reason: string | null; has_payment_account: boolean;
  operational: boolean; activated_at: string | null; setup_fee_due: boolean;
  pending_checkout: { plan: string; interval: string; started_at: string } | null;
  facilities: { id: string; name: string; plan_key: string; plan_name: string; asset_limit: number | null; active_assets: number }[];
}

type Result<T> = ({ ok: true } & T) | { ok: false; code: ApiCode };
export interface Owner { supabase: SupabaseClient; userId: string; orgId: string; status: ActivationStatus }

/** Who is asking, which organisation they bill for, and the verified state. Everything comes from the session and the database. */
export async function loadOwner(supabase: SupabaseClient): Promise<Result<{ owner: Owner }>> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, code: "unauthenticated" };
  const { data: m } = await supabase.from("memberships").select("org_id").limit(1).maybeSingle();
  if (!m) return { ok: false, code: "forbidden" };
  const { data, error } = await supabase.rpc("get_activation_status", { p_org: m.org_id });
  if (error) return { ok: false, code: error.code === "42501" || /not authorised/i.test(error.message) ? "forbidden" : "server_error" };
  return { ok: true, owner: { supabase, userId: auth.user.id, orgId: m.org_id as string, status: data as ActivationStatus } };
}

export const isPlan = (v: unknown): v is PlanKey => typeof v === "string" && (SELF_SERVICE_PLANS as readonly string[]).includes(v);
export const isInterval = (v: unknown): v is Interval => typeof v === "string" && (INTERVALS as readonly string[]).includes(v);

const bucket = () => Math.floor(Date.now() / 3_600_000);
const key = (...parts: string[]) => createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 48);

export async function startCheckout(o: Owner, plan: unknown, interval: unknown): Promise<Result<{ url: string }>> {
  if (!isPlan(plan) || !isInterval(interval)) return { ok: false, code: "invalid_plan" };
  if ((await currentBillingMode()) === "enquiry") return { ok: false, code: "checkout_unavailable" };
  const s = o.status;
  // Paid, approved or suspended organisations change plan in the provider's portal; only never-paid (or ended) ones check out here.
  if (!["payment_required", "processing", "cancelled"].includes(s.state)) return { ok: false, code: "already_subscribed" };
  const priceId = await resolvePriceId(plan, interval);
  if (!priceId) return { ok: false, code: "checkout_unavailable" };
  // The setup fee is charged once: only while the database says this organisation has never been activated.
  const setupPriceId = s.setup_fee_due ? await resolveSetupPriceId(plan) : null;
  const base = serverEnv().APP_URL;
  try {
    // Resuming: earlier, unfinished checkout links are expired first, so a customer cannot end up with two subscriptions.
    const { data: openData } = await adminClient().rpc("open_checkout_sessions", { p_org: o.orgId });
    const open = Array.isArray(openData) ? (openData as string[]) : [];
    for (const id of open) await expireCheckoutSession(id);
    const { data: customer } = await adminClient().rpc("billing_customer_id", { p_org: o.orgId });
    const session = await createCheckoutSession({
      orgId: o.orgId, planKey: plan, interval, priceId, quantity: Math.max(1, s.facilities.length), customerId: typeof customer === "string" ? customer : null,
      setupPriceId,
      successUrl: `${base}/manage/billing?checkout=return`, cancelUrl: `${base}/manage/billing?checkout=cancelled`,
      // Two clicks at the same moment share one session; a later retry (after the old link was expired above) gets a fresh one,
      // because the expired sessions are part of the key. Reusing a key after expiring its session would hand back the dead link.
      idempotencyKey: key("checkout", o.orgId, plan, interval, setupPriceId ?? "", ...open),
    });
    const { error } = await adminClient().rpc("record_billing_checkout", { p_org: o.orgId, p_session: session.id, p_plan: plan, p_interval: interval, p_user: o.userId, p_setup_fee: setupPriceId !== null });
    if (error) logServerError("record_billing_checkout_failed", error);   // the dashboard just won't say "processing"; activation is unaffected
    return { ok: true, url: session.url };
  } catch (e) {
    logServerError("checkout_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    return { ok: false, code: "provider_error" };
  }
}

export async function startPortal(o: Owner): Promise<Result<{ url: string }>> {
  if ((await currentBillingMode()) === "enquiry") return { ok: false, code: "checkout_unavailable" };
  const { data: customer } = await adminClient().rpc("billing_customer_id", { p_org: o.orgId });
  if (typeof customer !== "string" || !customer) return { ok: false, code: "no_payment_account" };
  try {
    const r = await createPortalSession(customer, `${serverEnv().APP_URL}/manage/billing`, key("portal", o.orgId, String(bucket())));
    return { ok: true, url: r.url };
  } catch (e) {
    logServerError("portal_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    return { ok: false, code: "provider_error" };
  }
}
