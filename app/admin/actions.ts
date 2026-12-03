"use server";

import { revalidatePath, updateTag } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import type { FormState } from "@/lib/form-state";
import { configuredOwnerId, isPlatformOwner, requirePlatformOwner } from "@/lib/platform-owner";
import { siteSettingsSchema, siteSettingsTag } from "@/lib/site-settings";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { loginSchema, timezoneSchema, uuidSchema } from "@/lib/validators";

const facilitySchema = z.object({
  facilityId: uuidSchema,
  name: z.string().trim().min(1).max(120),
  timezone: timezoneSchema,
  overdueHours: z.coerce.number().int().min(1).max(720),
});

export async function ownerLogin(_state: FormState, formData: FormData): Promise<FormState> {
  if (!configuredOwnerId()) notFound();
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Enter your email and password." };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: "Unable to sign in to the owner console." };
  if (!isPlatformOwner(data.user)) {
    await supabase.auth.signOut({ scope: "local" });
    return { error: "Unable to sign in to the owner console." };
  }
  redirect("/admin");
}

export async function saveWebsite(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePlatformOwner();
  const parsed = siteSettingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Check the text, email address and prices." };
  const { error } = await adminClient().rpc("platform_save_site_settings", {
    p_actor_id: actor,
    p_settings: parsed.data,
  });
  if (error) return { error: "Website settings could not be saved." };
  updateTag(siteSettingsTag);
  revalidatePath("/(marketing)", "layout");
  return { message: "Website settings saved." };
}

export async function updateFacility(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePlatformOwner();
  const parsed = facilitySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Enter a facility name, valid time zone and overdue threshold." };
  const { facilityId, name, timezone, overdueHours } = parsed.data;
  const { error } = await adminClient().rpc("platform_update_facility", {
    p_actor_id: actor,
    p_facility_id: facilityId,
    p_name: name,
    p_timezone: timezone,
    p_overdue_hours: overdueHours,
  });
  if (error) return { error: "Facility settings could not be saved." };
  revalidatePath("/admin");
  return { message: "Facility settings saved." };
}

export async function addManager(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePlatformOwner();
  const input = z.object({ facilityId: uuidSchema, email: z.email().max(254) })
    .safeParse(Object.fromEntries(formData));
  if (!input.success) return { error: "Enter a valid manager email address." };
  const { data, error } = await adminClient().rpc("platform_add_manager", {
    p_actor_id: actor,
    p_facility_id: input.data.facilityId,
    p_email: input.data.email,
  });
  if (error) {
    const expected = [
      "This manager must create and confirm an account first",
      "This account already belongs to another organisation",
    ];
    return { error: expected.includes(error.message) ? error.message : "Manager access could not be granted." };
  }
  revalidatePath("/admin");
  return { message: data ? "Manager access granted." : "This account already has access." };
}

export async function removeManager(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await requirePlatformOwner();
  const input = z.object({ facilityId: uuidSchema, managerId: uuidSchema, confirm: z.literal("on") })
    .safeParse(Object.fromEntries(formData));
  if (!input.success) return { error: "Confirm that you want to remove manager access." };
  const { data, error } = await adminClient().rpc("platform_remove_manager", {
    p_actor_id: actor,
    p_facility_id: input.data.facilityId,
    p_manager_id: input.data.managerId,
  });
  if (error || !data) return { error: "Manager access could not be removed." };
  revalidatePath("/admin");
  return { message: "Manager access removed." };
}
