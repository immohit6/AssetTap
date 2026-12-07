"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { errorCodeFromDb } from "@/lib/flash";
import { createClient } from "@/lib/supabase/server";
import { requireFreshCode } from "@/lib/platform";
import { timezoneSchema } from "@/lib/validators";

const clientSchema = z.object({
  orgName: z.string().trim().min(1).max(120),
  facilityName: z.string().trim().min(1).max(120),
  timezone: timezoneSchema,
  adminEmail: z.string().trim().toLowerCase().email().max(254),
});

/** Set up a client. The database checks that the caller is a platform operator signed in with their authenticator code; nothing here is trusted. */
export async function createClientAction(formData: FormData) {
  const parsed = clientSchema.safeParse({
    orgName: formData.get("orgName"), facilityName: formData.get("facilityName"),
    timezone: formData.get("timezone"), adminEmail: formData.get("adminEmail"),
  });
  if (!parsed.success) redirect("/platform/clients/new?error=client_invalid");
  await requireFreshCode("/platform/clients/new");
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/platform/login");
  const { error } = await supabase.rpc("platform_create_client", {
    p_org_name: parsed.data.orgName, p_facility_name: parsed.data.facilityName,
    p_timezone: parsed.data.timezone, p_admin_email: parsed.data.adminEmail,
  });
  if (error) redirect(`/platform/clients/new?error=${errorCodeFromDb(error.message)}`);
  redirect("/platform?ok=client_created");
}
