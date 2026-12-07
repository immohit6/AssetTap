"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { onboardingSchema } from "@/lib/validators";
import { readIntent } from "@/lib/billing/plans";

export async function onboardingAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = onboardingSchema.safeParse({
    orgName: formData.get("orgName"), facilityName: formData.get("facilityName"),
    timezone: formData.get("timezone") || undefined, overdueHours: formData.get("overdueHours") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  // The plan chosen on the website travels with the account (validated again here and in the database); expired or odd values mean Essential.
  const intent = readIntent(auth.user.user_metadata?.plan_intent);
  const { error } = await supabase.rpc("create_organization_with_facility", {
    p_org_name: parsed.data.orgName, p_facility_name: parsed.data.facilityName,
    p_timezone: parsed.data.timezone, p_overdue_hours: parsed.data.overdueHours,
    p_plan: intent.plan, p_interval: intent.interval,
  });
  if (error) return { error: /already belong/i.test(error.message) ? "Your organisation is already set up. Log in again to continue." : friendlyDbError(error.message) };
  redirect("/account/payment");   // nothing opens until the first payment is confirmed
}
