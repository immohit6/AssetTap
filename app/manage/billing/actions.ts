"use server";
import { redirect } from "next/navigation";
import { isInterval, isPlan, loadOwner, startCheckout, startPortal } from "@/lib/billing/checkout";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { getManagerContext } from "@/lib/auth";
import { changePlan } from "@/lib/billing/plan-change";
import { planOnSale } from "@/lib/billing/catalogue";
import { applyMarketingChoice, checkLegalAgreement } from "@/lib/consent";

/** Both forms post here. The plan and interval are checked against an allow-list; prices and the organisation come from the server. */
export async function checkoutAction(formData: FormData): Promise<void> {
  const supabase = await createClient();
  const who = await loadOwner(supabase);
  // Unpaid organisations pay from /account/payment (outside the manager area); everyone else from the billing page.
  const back = who.ok && who.owner.status.state !== "payment_required" && who.owner.status.state !== "processing" ? "/manage/billing" : "/account/payment";
  if (!who.ok) redirect(`${back}?problem=${who.code}`);
  const plan = formData.get("plan"); const interval = formData.get("interval");
  // Before the first payment the customer may still pick a different plan; the database refuses this once paid.
  if (back === "/account/payment" && (who.owner.status.plan_key !== plan || who.owner.status.interval !== interval) && isPlan(plan) && isInterval(interval) && (await planOnSale(plan)) === true) {
    await supabase.rpc("set_pending_plan", { p_org: who.owner.orgId, p_plan: plan, p_interval: interval });
  }
  // The agreement box: ticked, and for the versions that are in force now (checked on the server, never trusted from the browser).
  const agreement = await checkLegalAgreement(formData);
  if (agreement === "unreadable") redirect(`${back}?problem=checkout_unavailable`);
  if (agreement === "missing" || agreement === "changed") redirect(`${back}?problem=legal_required`);
  await applyMarketingChoice(supabase, formData);   // optional, separate, only ever turns promotional email ON when ticked
  const r = await startCheckout(who.owner, plan, interval, formData.get("promotion_code"), agreement === "agreed");
  if (!r.ok) redirect(`${back}?problem=${r.code}`);
  redirect(r.url);
}

export async function portalAction(): Promise<void> {
  const who = await loadOwner(await createClient());
  if (!who.ok) redirect(`/manage/billing?problem=${who.code}`);
  const r = await startPortal(who.owner);
  if (!r.ok) redirect(`/manage/billing?problem=${r.code}`);
  redirect(r.url);
}

const PLAN_PROBLEM: Record<string, string> = { invalid: "plan_invalid", unavailable: "plan_unavailable", refused: "plan_refused", provider_error: "plan_provider", server_error: "plan_server", busy: "plan_busy", quote_changed: "plan_quote_changed" };

/**
 * Upgrade or downgrade. The plan, interval, items to keep and reason come from the form; the organisation, prices and permission
 * come from the session and the database. Stripe is changed first; nothing changes here if Stripe refuses.
 */
export async function changePlanAction(formData: FormData): Promise<void> {
  const { supabase, orgId, can } = await getManagerContext();
  const plan = String(formData.get("plan") ?? "");
  const interval = String(formData.get("interval") ?? "");
  const back = `/manage/billing/change?plan=${encodeURIComponent(plan.slice(0, 30))}&interval=${encodeURIComponent(interval.slice(0, 10))}`;
  if (!can("manage_billing")) redirect(`${back}&problem=plan_refused`);
  const keep = formData.getAll("keep").map(String).slice(0, 5000);
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 500) || null;
  // Optional: the amount shown to the customer as "due today" (cents). When present, the server will not charge materially more than it.
  const acceptedRaw = String(formData.get("accepted_due_cents") ?? "");
  const accepted = /^\d{1,9}$/.test(acceptedRaw) ? Number(acceptedRaw) : null;
  const r = await changePlan(supabase, orgId, plan, interval, keep, reason, accepted);
  if (!r.ok) {
    const m = "message" in r ? r.message ?? "" : "";
    const code = /why you are moving/i.test(m) ? "plan_reason" : /allows \d+/i.test(m) ? "plan_keep_limit" : /already your plan/i.test(m) ? "plan_same"
      : /active subscription/i.test(m) ? "plan_no_subscription" : /expired/i.test(m) ? "plan_expired" : PLAN_PROBLEM[r.code] ?? "plan_server";
    redirect(`${back}&problem=${code}`);
  }
  revalidatePath("/manage", "layout");
  redirect(r.confirmed ? "/manage/billing?changed=1" : "/manage/billing?changed=pending");
}

/** A manager chooses which items stay active at the current facility (within the plan's allowance). */
export async function planItemsAction(formData: FormData): Promise<void> {
  const { supabase, facility, can } = await getManagerContext();
  if (!can("manage_assets")) redirect("/manage/plan-items?problem=forbidden");
  const keep = formData.getAll("keep").map(String).filter((k) => /^[0-9a-f-]{36}$/i.test(k)).slice(0, 5000);
  const { error } = await supabase.rpc("assets_plan_selection", { p_facility: facility.id, p_keep: keep });
  if (error) {
    const code = /allows \d+/i.test(error.message) ? "too_many" : /no item limit/i.test(error.message) ? "unlimited" : "failed";
    redirect(`/manage/plan-items?problem=${code}`);
  }
  revalidatePath("/manage", "layout");
  redirect("/manage/plan-items?saved=1");
}
