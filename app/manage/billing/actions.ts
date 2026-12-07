"use server";
import { redirect } from "next/navigation";
import { isInterval, isPlan, loadOwner, startCheckout, startPortal } from "@/lib/billing/checkout";
import { createClient } from "@/lib/supabase/server";

/** Both forms post here. The plan and interval are checked against an allow-list; prices and the organisation come from the server. */
export async function checkoutAction(formData: FormData): Promise<void> {
  const supabase = await createClient();
  const who = await loadOwner(supabase);
  // Unpaid organisations pay from /account/payment (outside the manager area); everyone else from the billing page.
  const back = who.ok && who.owner.status.state !== "payment_required" && who.owner.status.state !== "processing" ? "/manage/billing" : "/account/payment";
  if (!who.ok) redirect(`${back}?problem=${who.code}`);
  const plan = formData.get("plan"); const interval = formData.get("interval");
  // Before the first payment the customer may still pick a different plan; the database refuses this once paid.
  if (back === "/account/payment" && (who.owner.status.plan_key !== plan || who.owner.status.interval !== interval) && isPlan(plan) && isInterval(interval)) {
    await supabase.rpc("set_pending_plan", { p_org: who.owner.orgId, p_plan: plan, p_interval: interval });
  }
  const r = await startCheckout(who.owner, plan, interval);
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
