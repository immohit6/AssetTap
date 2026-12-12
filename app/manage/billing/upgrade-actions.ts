"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getManagerContext } from "@/lib/auth";
import { requestUpgrade } from "@/lib/billing/upgrade";
import { safeManageReturn, withQueryParam } from "@/lib/safe-return";

/**
 * "Ask the plan owner to upgrade": for managers who cannot change the plan. Fields: `feature` (a feature key, or empty for "a higher item
 * limit") and `returnTo` (a manager page). The facility comes from the session, never from the form. The database records and audits it.
 */
export async function requestUpgradeAction(formData: FormData): Promise<void> {
  const back = safeManageReturn(formData.get("returnTo"), "/manage");
  const raw = String(formData.get("feature") ?? "").trim();
  const { supabase, facility } = await getManagerContext();
  const status = await requestUpgrade(supabase, facility.id, raw === "" ? null : raw);
  if (status === "not_needed") redirect(back);   // nothing to unlock: no thank-you for a request that was not recorded
  if (status === "recorded") { revalidatePath("/manage", "layout"); redirect(withQueryParam(back, "ok", "upgrade_requested")); }
  if (status === "already_requested") redirect(withQueryParam(back, "ok", "upgrade_already_requested"));
  if (status === "can_upgrade") redirect("/manage/billing/change");
  redirect(withQueryParam(back, "error", status === "rate_limited" ? "upgrade_rate_limited" : "upgrade_request_failed"));
}
