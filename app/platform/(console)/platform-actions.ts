"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

/** Friendly messages from the database's own refusals. Anything unexpected becomes a generic message (never raw errors). */
function short(message: string | undefined): string {
  const m = message ?? "";
  if (/authenticator code again/i.test(m)) return "reauth";
  const known = [/already been decided/, /decide your own/, /Record (how|the reason)/, /Platform staff authenticators/, /Choose (reset|owner)/,
    /Give a reason/, /No account has that e-mail/, /change your own platform role/, /belongs to a customer organisation/, /remove yourself/,
    /Keep at least one platform owner/, /not platform staff/, /Unknown request/];
  return known.some((r) => r.test(m)) ? m : "Something went wrong. Please try again.";
}

function back(path: string, error?: string, ok?: string): never {
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(path)}`);
  const q = error ? `?error=${encodeURIComponent(error)}` : ok ? `?ok=${encodeURIComponent(ok)}` : "";
  redirect(path + q);
}

const enquirySchema = z.object({
  id: z.string().uuid(), status: z.enum(["new", "read", "replied", "spam"]), show: z.enum(["new", "read", "replied", "spam", "all"]).catch("new"),
});

/** Mark a website enquiry new, read, replied or spam. The database re-checks the platform role and writes the audit entry. */
export async function setEnquiryStatusAction(formData: FormData) {
  const parsed = enquirySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) back("/platform/enquiries", "That change was not understood. Please try again.");
  const path = `/platform/enquiries?show=${parsed.data.show}`;
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_set_website_enquiry_status", { p_id: parsed.data.id, p_status: parsed.data.status });
  if (error) { logServerError("platform_enquiry_status_failed", error); redirect(`${path}&error=${encodeURIComponent("Could not update that enquiry. Please try again.")}`); }
  redirect(`${path}&ok=${encodeURIComponent("Saved.")}`);
}

const resolveSchema = z.object({
  id: z.string().uuid(), action: z.enum(["reset", "reject"]),
  verification: z.string().trim().max(300), note: z.string().trim().min(5).max(300),
});

/** Decide a lost-authenticator request. The database checks the role, a fresh code, the identity-check note, and audits it. */
export async function resolveMfaRequestAction(formData: FormData) {
  const parsed = resolveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) back("/platform/mfa-recovery", "Record the reason for your decision (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_resolve_mfa_request", {
    p_request: parsed.data.id, p_action: parsed.data.action, p_verification: parsed.data.verification, p_note: parsed.data.note,
  });
  if (error) { if (short(error.message).startsWith("Something")) logServerError("platform_mfa_resolve_failed", error); back("/platform/mfa-recovery", short(error.message)); }
  back("/platform/mfa-recovery", undefined, parsed.data.action === "reset" ? "The authenticator was reset and the person was signed out everywhere. They have been emailed." : "The request was rejected.");
}

const adminSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254), role: z.enum(["owner", "service_admin"]), reason: z.string().trim().min(5).max(200) });

export async function setPlatformAdminAction(formData: FormData) {
  const parsed = adminSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) back("/platform/admins", "Enter the email, choose a role and give a reason (5 to 200 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_set_admin", { p_email: parsed.data.email, p_role: parsed.data.role, p_reason: parsed.data.reason });
  if (error) back("/platform/admins", short(error.message));
  back("/platform/admins", undefined, "Saved. The person must set up their own authenticator before they can use the portal.");
}

const removeSchema = z.object({ user: z.string().uuid(), reason: z.string().trim().min(5).max(200) });

export async function removePlatformAdminAction(formData: FormData) {
  const parsed = removeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) back("/platform/admins", "Give a reason (5 to 200 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_remove_admin", { p_user: parsed.data.user, p_reason: parsed.data.reason });
  if (error) back("/platform/admins", short(error.message));
  back("/platform/admins", undefined, "Removed from platform staff.");
}
