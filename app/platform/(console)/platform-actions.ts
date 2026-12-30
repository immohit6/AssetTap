"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";
import { cleanVersionName, sydneyMidnightIso } from "@/lib/company-format";
import { randomUUID } from "node:crypto";
import { getContacts } from "@/lib/company";
import { requirePlatform } from "@/lib/platform";
import { serverEnv } from "@/lib/env";
import { adminClient } from "@/lib/supabase/admin";
import { unsubscribeUrls } from "@/lib/marketing";
import { configuredSender } from "@/lib/notifications/sender";
import { NoSenderError, addressed, addressedPromotion, identityFor, routingFor, type MailStream } from "@/lib/notifications/streams";
import { TEST_STREAM_LABEL, buildTestEmail } from "@/lib/notifications/test-email";

/** Friendly messages from the database's own refusals. Anything unexpected becomes a generic message (never raw errors). */
function short(message: string | undefined): string {
  const m = message ?? "";
  if (/authenticator code again/i.test(m)) return "reauth";
  const known = [/already been decided/, /decide your own/, /Record (how|the reason)/, /Platform staff authenticators/, /Choose (reset|owner)/,
    /Give a reason/, /No account has that e-mail/, /change your own platform role/, /belongs to a customer organisation/, /remove yourself/,
    /Keep at least one platform owner/, /not platform staff/, /Unknown request/,
    /does not pass the (ABN|ACN) check/, /Australian phone number/, /not a valid email/, /cannot contain/, /is too long/, /can be changed but not removed/,
    /Choose an effective date/, /version name can use/, /already used/, /Save the text first/, /Choose whether/,
    /Too many test emails/, /Unknown email type/,
    /Enter the email address on the customer/, /Use Forgot password/, /does not belong to a customer organisation/, /confirmed who this person is/,
    /reset links have already been sent/];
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

export interface ResetLookup {
  error?: string;
  person?: { user_id: string; email: string; full_name: string; phone_on_file: string; is_platform_staff: boolean; is_self: boolean;
    organisations: { name: string; role: string }[]; has_authenticator: boolean; sent_last_hour: number };
  notFound?: boolean;
}

/** Finds a customer manager by the e-mail on their account, so the operator can see the phone on file before calling back. Logged. */
export async function lookupPasswordResetAction(_prev: ResetLookup, formData: FormData): Promise<ResetLookup> {
  const email = z.string().trim().toLowerCase().email().max(254).safeParse(formData.get("email"));
  if (!email.success) return { error: "Enter the email address on the customer's account." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_password_reset_lookup", { p_email: email.data });
  if (error) {
    const m = short(error.message);
    if (m.startsWith("Something")) logServerError("platform_reset_lookup_failed", { code: error.code });
    return { error: m === "reauth" ? "Enter your authenticator code again, then search again." : m };
  }
  const r = data as { found: boolean } & NonNullable<ResetLookup["person"]>;
  return r.found ? { person: r } : { notFound: true };
}

const sendResetSchema = z.object({ user: z.string().uuid(), verification: z.string().trim().max(300) });

/**
 * Sends the normal password reset e-mail to the address already on the customer's account. The database checks the role,
 * a fresh code, the identity-check note and the hourly limit, and logs it before anything is sent. The operator never
 * sees the link: Supabase Auth e-mails it straight to the person, and it expires after an hour.
 */
export async function sendPasswordResetAction(formData: FormData) {
  const path = "/platform/mfa-recovery";
  const parsed = sendResetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) back(path, "Record how you confirmed who this person is (10 to 300 characters).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_request_password_reset", { p_user: parsed.data.user, p_verification: parsed.data.verification });
  if (error) { const m = short(error.message); if (m.startsWith("Something")) logServerError("platform_reset_authorise_failed", { code: error.code }); back(path, m); }
  const email = (data as { email: string }).email;
  // A client that keeps no session, so nothing about the link is stored in the operator's browser.
  const { error: sendError } = await adminClient().auth.resetPasswordForEmail(email, { redirectTo: `${serverEnv().APP_URL}/auth/confirm?next=/reset-password` });
  if (sendError) {
    logServerError("platform_reset_send_failed", { code: sendError.code, status: sendError.status });
    back(path, "The reset email could not be sent just now (it was logged as attempted). Please try again in a few minutes.");
  }
  back(path, undefined, "Reset link sent to the email on their account. It expires in one hour. They still need their authenticator code if they use one.");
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

// ---------------------------------------------------------------------------------------------------------------------
// Company details and Terms / Privacy text (owner only; the database checks the role and a fresh authenticator code again)
// ---------------------------------------------------------------------------------------------------------------------
const TEXT_FIELDS = ["legal_name", "trading_name", "abn", "acn", "sales_email", "support_email", "privacy_email", "accounts_email", "phone", "phone_hours",
  "address_line", "address_suburb", "address_state", "address_postcode", "governing_law_state", "staff_email", "staff_name", "admin_email", "admin_name", "billing_email", "billing_name", "promo_email", "promo_name"] as const;
const PUBLIC_KEYS = ["legal_name", "trading_name", "abn", "acn", "gst_registered", "sales_email", "support_email", "privacy_email", "phone", "phone_hours", "address", "governing_law_state"];

/** Save every company field from the form. An empty box clears that detail. The database validates each value and audits each change. */
export async function saveCompanyAction(formData: FormData) {
  const patch: Record<string, unknown> = {};
  for (const f of TEXT_FIELDS) {
    const v = formData.get(f);
    patch[f] = typeof v === "string" ? v.trim().slice(0, 300) : "";
  }
  patch.gst_registered = formData.get("gst_registered") === "on";
  patch.public_fields = PUBLIC_KEYS.filter((k) => formData.get(`public_${k}`) === "on");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_set_company_profile", { p: patch });
  if (error) { const m = short(error.message); if (m.startsWith("Something")) logServerError("platform_company_save_failed", error); back("/platform/company", m); }
  back("/platform/company", undefined, "Saved. The website and the app pick this up within about a minute.");
}

const testStreamSchema = z.enum(["staff", "admin", "billing", "promotion"]);

/**
 * Send one test email of a kind, to the owner's OWN sign-in address only. The address cannot be chosen by anyone: the database returns it after checking
 * the owner role and a fresh authenticator code, applying a limit of 10 an hour and writing the audit entry. It uses the SAVED sending address for that kind.
 * Nothing is counted, audited or sent while no email provider is connected, or while no address is saved for the kind.
 */
export async function sendTestEmailAction(formData: FormData) {
  const path = "/platform/company";
  const stream = testStreamSchema.safeParse(formData.get("stream"));
  if (!stream.success) back(path, "That kind of email was not understood.");
  const kind: MailStream = stream.data;
  const { supabase } = await requirePlatform("owner");
  const label = TEST_STREAM_LABEL[kind];
  const sender = configuredSender();
  if (!sender) back(path, "No email provider is connected yet, so a test cannot be sent. Your saved addresses are ready for when one is.");
  const routing = routingFor(await getContacts());
  if (!identityFor(routing, kind)) back(path, `Save a sending address for ${label} emails first, then send the test.`);

  const { data: to, error } = await supabase.rpc("platform_email_test_request", { p_stream: kind });
  if (error || typeof to !== "string" || !to) { const m = short(error?.message); if (m.startsWith("Something")) logServerError("platform_test_email_request_failed", error); back(path, m); }
  try {
    let message = buildTestEmail(kind, to, randomUUID());
    if (kind === "promotion") {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) back(path, "Something went wrong. Please try again.");
      const u = unsubscribeUrls(serverEnv().APP_URL, user.id);
      message = addressedPromotion(message, routing, { unsubscribeUrl: u.page, oneClickUrl: u.oneClick });
    } else message = addressed(message, kind, routing);
    await sender.send(message);
  } catch (e) {
    if (e instanceof NoSenderError) back(path, `Save a sending address for ${label} emails first, then send the test.`);
    logServerError("platform_test_email_send_failed", e);
    back(path, "The test email could not be sent. Check the email provider settings and try again.");
  }
  back(path, undefined, `Test ${label} email sent to your own sign-in address. Check your inbox, and your spam folder.`);
}

const legalDocSchema = z.enum(["terms", "privacy"]);

export async function saveLegalDraftAction(formData: FormData) {
  const doc = legalDocSchema.safeParse(formData.get("doc"));
  const body = formData.get("body");
  if (!doc.success || typeof body !== "string") back("/platform/legal", "That change was not understood. Please try again.");
  const path = `/platform/legal?doc=${doc.data}`;
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_save_legal_draft", { p_doc: doc.data, p_body: body });
  if (error) { const m = short(error.message); if (m.startsWith("Something")) logServerError("platform_legal_draft_failed", error); back(path, m); }
  back(path, undefined, "Draft saved. It is not public until you publish it.");
}

const publishSchema = z.object({
  doc: legalDocSchema, version: z.string().trim().min(1).max(40), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  requires: z.enum(["yes", "no"]), confirm: z.literal("yes"),
});

/** Publish the saved draft as a named, dated version. Published text can never be edited or deleted. */
export async function publishLegalAction(formData: FormData) {
  const doc = legalDocSchema.safeParse(formData.get("doc"));
  const path = `/platform/legal?doc=${doc.success ? doc.data : "terms"}`;
  const parsed = publishSchema.safeParse({ doc: formData.get("doc"), version: cleanVersionName(String(formData.get("version") ?? "")), date: formData.get("date"), requires: formData.get("requires") ?? "no", confirm: formData.get("confirm") });
  if (!parsed.success) back(path, "Fill in the version name and date, and tick the box to confirm.");
  const iso = sydneyMidnightIso(parsed.data.date);
  if (!iso) back(path, "That date was not understood.");
  // today (or any earlier day) means "from now", so the text is live as soon as it is published
  const when = new Date(iso) < new Date() ? new Date().toISOString() : iso;
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_publish_legal", { p_doc: parsed.data.doc, p_version: parsed.data.version, p_effective_from: when, p_requires_acceptance: parsed.data.requires === "yes" });
  if (error) { const m = short(error.message); if (m.startsWith("Something")) logServerError("platform_legal_publish_failed", error); back(path, m); }
  back(path, undefined, "Published. It now shows on the public pages within about a minute.");
}
