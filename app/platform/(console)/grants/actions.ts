"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

const PATH = "/platform/grants";

/** The database writes these messages for people; anything else becomes a generic one (never raw errors). */
const KNOWN = [/Give a reason/, /Choose an end date/, /not available to grant/, /Unknown facility/, /Not authorised/, /Unknown grant/, /already/];
function message(m: string | undefined): string {
  const text = m ?? "";
  if (/authenticator code again/i.test(text)) return "reauth";
  return KNOWN.some((r) => r.test(text)) ? text : "Something went wrong. Please try again.";
}
function back(error?: string, ok?: string): never {
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(PATH)}`);
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : ok ? `${PATH}?ok=${encodeURIComponent(ok)}` : PATH);
}

const KEY = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);
const grantSchema = z.object({
  facility: z.string().uuid(), kind: z.enum(["feature", "extra_assets"]),
  feature: z.union([KEY, z.literal("")]).optional(), amount: z.union([z.coerce.number().int().min(1).max(10000), z.literal("")]).optional(),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().min(5).max(300),
});

/** Give one facility a feature (or extra items) until a date. The database needs the platform owner, a fresh authenticator code and the reason, and logs it. */
export async function grantAccessAction(formData: FormData) {
  const p = grantSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Choose a customer, what to give, an end date and a reason (5 to 300 characters).");
  const d = p.data;
  if (d.kind === "feature" && !d.feature) back("Choose which feature to give.");
  if (d.kind === "extra_assets" && !d.amount) back("Say how many extra items to allow.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_grant_access", {
    p_facility: d.facility, p_kind: d.kind, p_feature: d.kind === "feature" ? d.feature : null, p_amount: d.kind === "extra_assets" ? Number(d.amount) : null,
    p_reason: d.reason, p_expires_at: `${d.until}T23:59:00Z`,
  });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("grant_access_failed", error); back(message(error.message)); }
  back(undefined, "Access granted. It switches itself off at the end date, and this is recorded.");
}

export async function endGrantAction(formData: FormData) {
  const p = z.object({ grant: z.string().uuid() }).safeParse(Object.fromEntries(formData));
  if (!p.success) back("Something went wrong. Please try again.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_revoke_grant", { p_grant: p.data.grant });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("grant_end_failed", error); back(message(error.message)); }
  back(undefined, "That access has been ended.");
}
