"use server";
import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { logServerError } from "@/lib/log";
import { dollarsToCents } from "@/lib/billing/money";
import { createPrice, createProduct, StripeError } from "@/lib/billing/stripe";

const PATH = "/platform/pricing";

/** The database writes these messages for people; anything else becomes a generic one (never raw errors). */
const KNOWN = [/display name/, /whole cents/, /item limit/, /Unknown plan/, /already scheduled/, /already exist in Stripe/, /Give a reason/, /Create the Stripe prices/,
  /Only a draft/, /Only an unpublished/, /item limit differs/, /no billing record/, /already been paid/, /already waived/, /not platform staff|Not authorised/];

function message(m: string | undefined): string {
  const text = m ?? "";
  if (/authenticator code again/i.test(text)) return "reauth";
  return KNOWN.some((r) => r.test(text)) ? text : "Something went wrong. Please try again.";
}

function back(error?: string, ok?: string): never {
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(PATH)}`);
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : ok ? `${PATH}?ok=${encodeURIComponent(ok)}` : PATH);
}

const PLAN = z.enum(["starter", "professional", "business"]);

const saveSchema = z.object({
  plan: PLAN, display_name: z.string().trim().min(2).max(40),
  monthly: z.string(), annual: z.string(), setup: z.string(), max_assets: z.string().trim().regex(/^\d{0,6}$/), note: z.string().trim().max(300),
});

/** Create or replace this plan's draft. Amounts are entered in dollars and converted to whole cents here and re-checked by the database. */
export async function savePlanVersionAction(formData: FormData) {
  const p = saveSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Check the plan, name and limit, and keep the note under 300 characters.");
  const monthly = dollarsToCents(p.data.monthly), annual = dollarsToCents(p.data.annual), setup = dollarsToCents(p.data.setup);
  if (monthly === null || annual === null || setup === null) back("Enter prices as dollars and cents, like 29 or 29.90.");
  const maxAssets = p.data.max_assets === "" ? null : Number(p.data.max_assets);
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_plan_version_save", {
    p_plan: p.data.plan, p_display_name: p.data.display_name, p_monthly: monthly, p_annual: annual, p_setup: setup, p_max_assets: maxAssets, p_note: p.data.note || null,
  });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("pricing_save_failed", error); back(message(error.message)); }
  back(undefined, "Draft saved. Nothing changes for customers until you publish it.");
}

const versionSchema = z.object({ plan: PLAN, version: z.coerce.number().int().min(1).max(10_000) });

/**
 * Creates the Stripe Prices for a draft (test mode only). The database decides what to create (amounts come from the draft, and the call
 * is refused without a fresh authenticator code); each Price uses a fixed idempotency key, so a retry never makes a second one.
 */
export async function createStripePricesAction(formData: FormData) {
  const p = versionSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Unknown plan version.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_plan_version_stripe_needs", { p_plan: p.data.plan, p_version: p.data.version });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("pricing_needs_failed", error); back(message(error.message)); }
  const needs = data as { display_name: string; prices: { kind: "recurring" | "setup"; interval: "monthly" | "annual" | "once"; amount_cents: number }[] };
  let created = 0;
  const admin = adminClient();
  /** The plan's persistent Stripe Product: the stored one, or a new one recorded once (a race converges on the stored one). */
  const productFor = async (kind: "plan" | "setup"): Promise<string> => {
    const { data: have } = await admin.rpc("stripe_product_for", { p_plan: p.data.plan, p_kind: kind, p_livemode: false });
    if (typeof have === "string" && have) return have;
    const made = await createProduct({ planKey: p.data.plan, kind, displayName: needs.display_name, idempotencyKey: createHash("sha256").update(`product|${p.data.plan}|${kind}`).digest("hex").slice(0, 48) });
    const { data: stored, error: storeError } = await admin.rpc("record_stripe_product", { p_plan: p.data.plan, p_kind: kind, p_product_id: made.id, p_livemode: false });
    if (storeError || typeof stored !== "string") throw new Error("product_not_recorded");
    return stored;
  };
  try {
    for (const price of needs.prices) {
      const made = await createPrice({
        kind: price.kind, interval: price.interval, amountCents: price.amount_cents, planKey: p.data.plan, version: p.data.version, displayName: needs.display_name,
        productId: await productFor(price.kind === "setup" ? "setup" : "plan"),
        idempotencyKey: createHash("sha256").update(`price|${p.data.plan}|${p.data.version}|${price.kind}|${price.interval}|${price.amount_cents}`).digest("hex").slice(0, 48),
      });
      const { error: recordError } = await admin.rpc("record_stripe_price", {
        p_plan: p.data.plan, p_version: p.data.version, p_kind: price.kind, p_interval: price.interval, p_price_id: made.id, p_amount: price.amount_cents, p_livemode: made.livemode,
      });
      if (recordError) { logServerError("pricing_record_failed", recordError); back("Stripe made the price but we could not save it. Press the button again: it will not make a duplicate."); }
      created += 1;
    }
  } catch (e) {
    if (e instanceof StripeError && e.code === "test_mode_only") back("Prices are only created with a Stripe test key. Live prices need the owner's separate approval.");
    logServerError("pricing_stripe_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    back("Stripe did not accept the request. Nothing was published. Please try again.");
  }
  back(undefined, `Stripe test-mode prices are ready (${created} checked or created). You can now publish this version.`);
}

const publishSchema = versionSchema.extend({ when: z.string().trim().max(40), reason: z.string().trim().min(5).max(300) });

/** Publish now, or schedule (a date in the future). Prices must exist in test mode first; live mode is not switched on here. */
export async function publishPlanVersionAction(formData: FormData) {
  const p = publishSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a reason (5 to 300 characters).");
  let effective: string | null = null;
  if (p.data.when) {
    const t = Date.parse(`${p.data.when}T00:00:00+10:00`);   // the date is read as the start of that day in Sydney's standard time
    if (!Number.isFinite(t)) back("Enter the start date as day, month and year.");
    effective = new Date(t).toISOString();
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_plan_version_publish", {
    p_plan: p.data.plan, p_version: p.data.version, p_effective_from: effective, p_livemode: false, p_reason: p.data.reason,
  });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("pricing_publish_failed", error); back(message(error.message)); }
  back(undefined, data === "scheduled" ? "Scheduled. The new price takes effect on that date; existing customers keep their price." : "Published. New customers see the new price now; existing customers keep their price.");
}

const discardSchema = versionSchema.extend({ reason: z.string().trim().min(5).max(300) });

export async function discardPlanVersionAction(formData: FormData) {
  const p = discardSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_plan_version_discard", { p_plan: p.data.plan, p_version: p.data.version, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("pricing_discard_failed", error); back(message(error.message)); }
  back(undefined, "Discarded. It stays in the history.");
}

const waiveSchema = z.object({ org: z.string().uuid(), reason: z.string().trim().min(5).max(300) });

export async function waiveSetupFeeAction(formData: FormData) {
  const p = waiveSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Choose a customer and give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_setup_fee_waive", { p_org: p.data.org, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("setup_fee_waive_failed", error); back(message(error.message)); }
  back(undefined, "The setup fee is waived for that customer. This is recorded in the audit log.");
}
