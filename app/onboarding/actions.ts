"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { onboardingSchema } from "@/lib/validators";

export async function onboardingAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = onboardingSchema.safeParse({
    orgName: formData.get("orgName"), facilityName: formData.get("facilityName"),
    timezone: formData.get("timezone") || undefined, overdueHours: formData.get("overdueHours") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { error } = await supabase.rpc("create_organization_with_facility", {
    p_org_name: parsed.data.orgName, p_facility_name: parsed.data.facilityName,
    p_timezone: parsed.data.timezone, p_overdue_hours: parsed.data.overdueHours,
  });
  if (error) return { error: friendlyDbError(error.message) };
  redirect("/manage");
}
