import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/env";
import { logServerError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import type { ApiCode } from "@/lib/billing/api";
import { INTERVALS, SELF_SERVICE_PLANS, type Interval, type PlanKey } from "@/lib/billing/plans";
import { planOnSale } from "@/lib/billing/catalogue";
import { currentBillingMode, resolvePriceId, resolveSetupPriceId } from "@/lib/billing/pricing";
import { withBillingLock } from "@/lib/billing/lock";
import { legalStatus, recordLegalAcceptance } from "@/lib/legal";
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

const CODE_PROBLEM: Record<string, ApiCode> = { expired: "code_expired", used_up: "code_unavailable", already_used: "code_unavailable", wrong_plan: "code_wrong_plan" };

/** The customer's typed promotion code, checked by the database for this organisation and plan. Blank means no code. */
async function approvePromotion(orgId: string, plan: PlanKey, code: unknown): Promise<Result<{ promotion: { id: string; stripePromotionCodeId: string } | null }>> {
  const typed = typeof code === "string" ? code.trim() : "";
  if (!typed) return { ok: true, promotion: null };
  if (typed.length > 30) return { ok: false, code: "code_invalid" };
  const { data, error } = await adminClient().rpc("promotion_check", { p_org: orgId, p_code: typed, p_plan: plan });
  if (error) { logServerError("promotion_check_failed", error); return { ok: false, code: "server_error" }; }
  const r = data as { ok?: boolean; reason?: string; promotion_id?: string; stripe_promotion_code_id?: string } | null;
  if (!r?.ok) return { ok: false, code: CODE_PROBLEM[r?.reason ?? ""] ?? "code_invalid" };
  if (!r.promotion_id || !r.stripe_promotion_code_id) return { ok: false, code: "code_invalid" };
  return { ok: true, promotion: { id: r.promotion_id, stripePromotionCodeId: r.stripe_promotion_code_id } };
}

export async function startCheckout(o: Owner, plan: unknown, interval: unknown, promotionCode?: unknown, acceptLegal = false): Promise<Result<{ url: string }>> {
  if (!isPlan(plan) || !isInterval(interval)) return { ok: false, code: "invalid_plan" };
  if ((await currentBillingMode()) === "enquiry") return { ok: false, code: "checkout_unavailable" };
  // A plan the owner has switched off cannot be bought. If the list cannot be read, nothing is sold rather than guessing.
  const sale = await planOnSale(plan);
  if (sale === null) return { ok: false, code: "checkout_unavailable" };
  if (!sale) return { ok: false, code: "plan_unavailable" };
  const s = o.status;
  // Paid, approved or suspended organisations change plan in the provider's portal; only never-paid (or ended) ones check out here.
  if (!["payment_required", "processing", "cancelled"].includes(s.state)) return { ok: false, code: "already_subscribed" };
  // The approved Terms and Privacy Policy versions in force must be accepted before the first payment. Nothing is required until the owner publishes
  // versions. If the record cannot be read, no payment is taken. The browser only says "accepted"; the server decides which versions that means.
  const legal = await legalStatus(o.userId);
  if (!legal.ok) return { ok: false, code: "server_error" };
  if (legal.required && legal.missing.length > 0 && !(acceptLegal && (await recordLegalAcceptance(o.userId, "checkout")))) return { ok: false, code: "legal_required" };
  const priceId = await resolvePriceId(plan, interval);
  if (!priceId) return { ok: false, code: "checkout_unavailable" };
  // The setup fee is charged once: only while the database says this organisation has never been activated.
  let setupPriceId: string | null = null;
  if (s.setup_fee_due) {
    try { setupPriceId = await resolveSetupPriceId(plan); }
    catch (e) { logServerError("setup_fee_unavailable", e); return { ok: false, code: "checkout_unavailable" }; }   // never charge less, or something else, than what is shown
  }
  const approved = await approvePromotion(o.orgId, plan, promotionCode);
  if (!approved.ok) return approved;
  const base = serverEnv().APP_URL;
  // One checkout per customer at a time, across tabs and devices: the lock is held while the earlier links are expired and the new one is made.
  const locked = await withBillingLock(o.orgId, async (): Promise<Result<{ url: string }>> => {
    // The state may have changed since this page loaded (the other tab finished and the confirmation arrived): ask the database again.
    const { data: fresh, error: freshError } = await o.supabase.rpc("get_activation_status", { p_org: o.orgId });
    if (freshError) return { ok: false, code: "server_error" };
    if (!["payment_required", "processing", "cancelled"].includes((fresh as ActivationStatus).state)) return { ok: false, code: "already_subscribed" };
    try {
      // Resuming: earlier, unfinished checkout links are expired first, so a customer cannot end up with two subscriptions.
      const { data: openData } = await adminClient().rpc("open_checkout_sessions", { p_org: o.orgId });
      const open = Array.isArray(openData) ? (openData as string[]) : [];
      for (const id of open) await expireCheckoutSession(id);
      const { data: customer } = await adminClient().rpc("billing_customer_id", { p_org: o.orgId });
      const session = await createCheckoutSession({
        orgId: o.orgId, planKey: plan, interval, priceId, quantity: Math.max(1, s.facilities.length), customerId: typeof customer === "string" ? customer : null,
        setupPriceId, promotion: approved.promotion,
        successUrl: `${base}/manage/billing?checkout=return`, cancelUrl: `${base}/manage/billing?checkout=cancelled`,
        // Two clicks at the same moment share one session; a later retry (after the old link was expired above) gets a fresh one,
        // because the expired sessions are part of the key. Reusing a key after expiring its session would hand back the dead link.
        // "checkout-gst": the session changed shape when GST was added, so its keys never match one sent before (Stripe would refuse the reuse).
        idempotencyKey: key("checkout-gst", o.orgId, plan, interval, setupPriceId ?? "", approved.promotion?.id ?? "", ...open),
      });
      const { error } = await adminClient().rpc("record_billing_checkout", { p_org: o.orgId, p_session: session.id, p_plan: plan, p_interval: interval, p_user: o.userId, p_setup_fee: setupPriceId !== null });
      if (error) logServerError("record_billing_checkout_failed", error);   // the dashboard just won't say "processing"; activation is unaffected
      return { ok: true, url: session.url };
    } catch (e) {
      logServerError("checkout_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
      return { ok: false, code: "provider_error" };
    }
  });
  return locked.busy ? { ok: false, code: "busy" } : locked.value;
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
