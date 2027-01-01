"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { detailsSchema } from "@/lib/validators";

/** Give the organisation and first facility their real names. The database checks it is this person's own, still-pending organisation. */
export async function detailsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = detailsSchema.safeParse({
    orgName: formData.get("orgName"), facilityName: formData.get("facilityName"), timezone: formData.get("timezone") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { error } = await supabase.rpc("complete_organisation_details", {
    p_org_name: parsed.data.orgName, p_facility_name: parsed.data.facilityName, p_timezone: parsed.data.timezone,
  });
  if (error) return { error: /Not authorised/i.test(error.message) ? "These details have already been saved, or only the account owner can save them. Open your dashboard to continue." : friendlyDbError(error.message) };
  redirect("/manage");
}
