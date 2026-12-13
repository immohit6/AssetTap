"use server";
import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { logServerError } from "@/lib/log";
import { dollarsToCents } from "@/lib/billing/money";
import { keyIsLive } from "@/lib/billing/pricing";
import { createCoupon, createPrice, createProduct, createPromotionCode, deactivatePromotionCode, StripeError, updateSubscriptionPlan } from "@/lib/billing/stripe";

const PATH = "/platform/pricing";

/** The database writes these messages for people; anything else becomes a generic one (never raw errors). */
const KNOWN = [/display name/, /whole cents/, /item limit/, /Unknown plan/, /already scheduled/, /already exist in Stripe/, /Give a reason/, /Create the Stripe prices/,
  /Only a draft/, /Only an unpublished/, /At least one plan must stay on sale/, /Choose on or off/, /item limit differs/, /no billing record/, /already been paid/, /already waived/, /no active subscription/, /already on the newest/, /not platform staff|Not authorised/];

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

const onSaleSchema = z.object({ plan: PLAN, on: z.enum(["true", "false"]) });

/**
 * Switch a public plan on or off the website. Off means: not listed, not offered in upgrade prompts, no new sign-ups, checkouts or plan changes to it.
 * Customers already on it keep it. Needs a fresh authenticator code; the database checks that and refuses to switch off the last plan on sale.
 */
export async function setPlanOnSaleAction(formData: FormData) {
  const p = onSaleSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Choose a plan and on or off.");
  const on = p.data.on === "true";
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_plan_set_on_sale", {
    p_plan: p.data.plan, p_on_sale: on, p_reason: on ? "Plan switched on from the pricing page" : "Plan switched off from the pricing page",
  });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("plan_on_sale_failed", error); back(message(error.message)); }
  back(undefined, on ? "Switched on. It shows on the website within about 10 seconds." : "Switched off. It leaves the website within about 10 seconds. Customers already on it keep it.");
}

const versionSchema = z.object({ plan: PLAN, version: z.coerce.number().int().min(1).max(10_000) });

type Client = Awaited<ReturnType<typeof createClient>>;
type StepResult = { ok: true; created: number } | { ok: false; error: string };

/**
 * Creates the Stripe Prices for a draft (test mode only). The database decides what to create (amounts come from the draft, and the call
 * is refused without a fresh authenticator code); each Price uses a fixed idempotency key, so a retry never makes a second one.
 * Returns a result instead of redirecting, so a caller can carry on (or stop) without a redirect being swallowed by a try block.
 */
async function ensureStripePrices(supabase: Client, plan: z.infer<typeof PLAN>, version: number): Promise<StepResult> {
  const { data, error } = await supabase.rpc("platform_plan_version_stripe_needs", { p_plan: plan, p_version: version });
  if (error) { const m = message(error.message); if (m.startsWith("Something")) logServerError("pricing_needs_failed", error); return { ok: false, error: m }; }
  const needs = data as { display_name: string; prices: { kind: "recurring" | "setup"; interval: "monthly" | "annual" | "once"; amount_cents: number }[] };
  let created = 0;
  const admin = adminClient();
  /** The plan's persistent Stripe Product: the stored one, or a new one recorded once (a race converges on the stored one). */
  const productFor = async (kind: "plan" | "setup"): Promise<string> => {
    const { data: have } = await admin.rpc("stripe_product_for", { p_plan: plan, p_kind: kind, p_livemode: false });
    if (typeof have === "string" && have) return have;
    const made = await createProduct({ planKey: plan, kind, displayName: needs.display_name, idempotencyKey: createHash("sha256").update(`product|${plan}|${kind}`).digest("hex").slice(0, 48) });
    const { data: stored, error: storeError } = await admin.rpc("record_stripe_product", { p_plan: plan, p_kind: kind, p_product_id: made.id, p_livemode: false });
    if (storeError || typeof stored !== "string") throw new Error("product_not_recorded");
    return stored;
  };
  try {
    for (const price of needs.prices) {
      const made = await createPrice({
        kind: price.kind, interval: price.interval, amountCents: price.amount_cents, planKey: plan, version, displayName: needs.display_name,
        productId: await productFor(price.kind === "setup" ? "setup" : "plan"),
        idempotencyKey: createHash("sha256").update(`price|${plan}|${version}|${price.kind}|${price.interval}|${price.amount_cents}`).digest("hex").slice(0, 48),
      });
      const { error: recordError } = await admin.rpc("record_stripe_price", {
        p_plan: plan, p_version: version, p_kind: price.kind, p_interval: price.interval, p_price_id: made.id, p_amount: price.amount_cents, p_livemode: made.livemode,
      });
      if (recordError) { logServerError("pricing_record_failed", recordError); return { ok: false, error: "Stripe made the price but we could not save it. Press the button again: it will not make a duplicate." }; }
      created += 1;
    }
  } catch (e) {
    if (e instanceof StripeError && e.code === "test_mode_only") return { ok: false, error: "Prices are only created with a Stripe test key. Live prices need the owner's separate approval." };
    logServerError("pricing_stripe_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    return { ok: false, error: "Stripe did not accept the request. Nothing was published. Please try again." };
  }
  return { ok: true, created };
}

export async function createStripePricesAction(formData: FormData) {
  const p = versionSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Unknown plan version.");
  const r = await ensureStripePrices(await createClient(), p.data.plan, p.data.version);
  if (!r.ok) back(r.error);
  back(undefined, `Stripe test-mode prices are ready (${r.created} checked or created). You can now publish this version.`);
}

/** A date typed as day, month and year, read as the start of that day in Sydney's standard time; blank means now. */
function startOfDay(when: string): { iso: string | null } | null {
  if (!when) return { iso: null };
  const t = Date.parse(`${when}T00:00:00+10:00`);
  return Number.isFinite(t) ? { iso: new Date(t).toISOString() } : null;
}

const priceSchema = saveSchema.extend({ when: z.string().trim().max(40).default(""), intent: z.enum(["publish", "draft"]) });
const DEFAULT_REASON = "Price update from the pricing page";

/**
 * The one button: save this plan's price, create its Stripe test prices, then publish (or schedule) it. Each step is the same checked,
 * audited database call the three separate buttons used, run in the same order, and it stops at the first one that fails, so a saved
 * draft is never published by accident. "draft" only saves. Existing subscribers keep their price either way.
 */
export async function savePlanPriceAction(formData: FormData) {
  const p = priceSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Check the plan, name and limit, and keep the note under 300 characters.");
  const monthly = dollarsToCents(p.data.monthly), annual = dollarsToCents(p.data.annual), setup = dollarsToCents(p.data.setup);
  if (monthly === null || annual === null || setup === null) back("Enter prices as dollars and cents, like 29 or 29.90.");
  const start = startOfDay(p.data.intent === "publish" ? p.data.when : "");
  if (!start) back("Enter the start date as day, month and year.");
  const maxAssets = p.data.max_assets === "" ? null : Number(p.data.max_assets);
  const supabase = await createClient();
  const { data: version, error } = await supabase.rpc("platform_plan_version_save", {
    p_plan: p.data.plan, p_display_name: p.data.display_name, p_monthly: monthly, p_annual: annual, p_setup: setup, p_max_assets: maxAssets, p_note: p.data.note || null,
  });
  if (error || typeof version !== "number") { if (message(error?.message).startsWith("Something")) logServerError("pricing_save_failed", error); back(message(error?.message)); }
  if (p.data.intent === "draft") back(undefined, "Draft saved. It is private: the website does not change until you press Publish.");

  const stored = (e: string) => (e === "reauth" ? e : `Your draft is saved but NOT published. ${e}`);
  const prices = await ensureStripePrices(supabase, p.data.plan, version);
  if (!prices.ok) back(stored(prices.error));
  const reason = p.data.note.length >= 5 ? p.data.note : DEFAULT_REASON;
  const { data: outcome, error: publishError } = await supabase.rpc("platform_plan_version_publish", {
    p_plan: p.data.plan, p_version: version, p_effective_from: start.iso, p_livemode: false, p_reason: reason,
  });
  if (publishError) { if (message(publishError.message).startsWith("Something")) logServerError("pricing_publish_failed", publishError); back(stored(message(publishError.message))); }
  back(undefined, outcome === "scheduled"
    ? "Scheduled. The new price takes effect on that date; existing customers keep their price."
    : "Published. The website shows the new price within about 10 seconds. Existing customers keep the price they signed up on.");
}

const publishSchema = versionSchema.extend({ when: z.string().trim().max(40), reason: z.string().trim().min(5).max(300) });

/** Publish now, or schedule (a date in the future). Prices must exist in test mode first; live mode is not switched on here. */
export async function publishPlanVersionAction(formData: FormData) {
  const p = publishSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a reason (5 to 300 characters).");
  const start = startOfDay(p.data.when);
  if (!start) back("Enter the start date as day, month and year.");
  const effective = start.iso;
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

// ------------------------------------------------------------------ moving a grandfathered customer to the newest price

const migrateSchema = z.object({ org: z.string().uuid(), reason: z.string().trim().min(5).max(300) });

/**
 * One customer at a time. The database checks and audits first; then Stripe (test mode unless the owner approved live) moves the
 * subscription to the newest version's price with proration; then the version is stamped here. If the server stops after Stripe
 * has changed, Stripe's own confirmation stamps the version, so the result is the same.
 */
export async function migratePlanVersionAction(formData: FormData) {
  const p = migrateSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Choose a customer and give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_version_migrate_prepare", { p_org: p.data.org, p_reason: p.data.reason });
  if (error || !data) { if (message(error?.message).startsWith("Something")) logServerError("version_migrate_prepare_failed", error); back(message(error?.message)); }
  const i = data as { org_id: string; plan: "starter" | "professional" | "business"; interval: "monthly" | "annual"; subscription: string; to_version: number; quantity: number };
  const admin = adminClient();
  const live = keyIsLive();
  // The price must be the target version's own Stripe price from the database. Never the settings fallback, which is the OLD price.
  const { data: ids, error: idsError } = await admin.rpc("stripe_price_ids", { p_plan: i.plan, p_livemode: live });
  const target = ids as { version: number; monthly: string | null; annual: string | null } | null;
  const priceId = target && target.version === i.to_version ? (i.interval === "annual" ? target.annual : target.monthly) : null;
  if (idsError || !priceId) back("The newest version has no Stripe price in this mode yet. Create its Stripe prices first.");
  try {
    await updateSubscriptionPlan({
      subscriptionId: i.subscription, priceId, planKey: i.plan, interval: i.interval, quantity: Math.max(1, i.quantity), orgId: i.org_id,
      idempotencyKey: createHash("sha256").update(`version-migration|${i.org_id}|${i.plan}|${i.to_version}`).digest("hex").slice(0, 48),
    });
  } catch (e) {
    logServerError("version_migrate_provider_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    back("Stripe did not accept the change, so nothing was moved. Try again in a minute.");
  }
  const { error: stampError } = await admin.rpc("stamp_plan_version", { p_org: i.org_id, p_price_id: priceId });
  if (stampError) logServerError("version_migrate_stamp_failed", stampError);   // Stripe's confirmation stamps it too
  back(undefined, "That customer is moving to the newest price. Stripe charges or credits the difference for the rest of the billing period.");
}

// ------------------------------------------------------------------ promotions

const PROMO_KNOWN = [/3 to 30/, /Give the promotion a name/, /reason/, /percentage discount/, /fixed discount/, /Choose the type/, /Repeating discounts/, /applies once/, /redemption limit/,
  /expiry must be/, /Unknown plan/, /Unknown customer/, /already exists/, /already disabled/, /Only a pending/, /Not authorised/];
const promoMessage = (m: string | undefined) => { const t = m ?? ""; return /authenticator code again/i.test(t) ? "reauth" : PROMO_KNOWN.some((r) => r.test(t)) ? t : "Something went wrong. Please try again."; };

const promoSchema = z.object({
  code: z.string().trim().min(3).max(30), name: z.string().trim().max(80).default(""), kind: z.enum(["percent", "fixed"]),
  amount: z.string().trim().max(10), applies_to: z.enum(["recurring", "setup", "both"]), duration: z.enum(["once", "repeating", "forever"]).default("once"),
  months: z.string().trim().regex(/^\d{0,2}$/).default(""), max: z.string().trim().regex(/^\d{0,6}$/).default(""), expires: z.string().trim().max(10).default(""),
  plans: z.array(PLAN).max(3), org: z.union([z.literal(""), z.string().uuid()]).default(""), reason: z.string().trim().max(300).default(""),
});

/** Makes the promotion here first (pending), then mirrors it to Stripe in test mode; it becomes usable only when both are done. */
export async function createPromotionAction(formData: FormData) {
  const p = promoSchema.safeParse({ ...Object.fromEntries(formData), plans: formData.getAll("plans") });
  if (!p.success) back("Check the code, name, reason and numbers.");
  const d = p.data;
  const percent = d.kind === "percent" ? Number(d.amount) : null;
  const cents = d.kind === "fixed" ? dollarsToCents(d.amount) : null;
  if ((d.kind === "percent" && !/^\d{1,3}$/.test(d.amount)) || (d.kind === "fixed" && cents === null)) back(d.kind === "percent" ? "Enter a whole percentage, like 10." : "Enter the discount in dollars and cents, like 20.");
  let expires: string | null = null;
  if (d.expires) { const t = Date.parse(`${d.expires}T23:59:59+10:00`); if (!Number.isFinite(t)) back("Enter the expiry as day, month and year."); expires = new Date(t).toISOString(); }
  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc("platform_promotion_create", {
    p_code: d.code, p_name: d.name || d.code, p_kind: d.kind, p_percent: percent, p_amount_cents: cents, p_applies_to: d.applies_to, p_duration: d.duration,
    p_months: d.duration === "repeating" ? Number(d.months || 0) || null : null, p_max: d.max ? Number(d.max) : null, p_expires_at: expires,
    p_plans: d.plans.length ? d.plans : null, p_org: d.org || null, p_reason: d.reason.length >= 5 ? d.reason : "Created from the pricing page",
  });
  if (error || typeof id !== "string") { if (promoMessage(error?.message).startsWith("Something")) logServerError("promotion_create_failed", error); back(promoMessage(error?.message)); }
  const sent = await mirrorPromotion(supabase, id);
  if (!sent) back("Saved here, but Stripe did not accept it yet. It cannot be used until you press “Send to Stripe” on it.");
  back(undefined, "Promotion created and ready in Stripe test mode.");
}

const idSchema = z.object({ id: z.string().uuid() });

export async function sendPromotionToStripeAction(formData: FormData) {
  const p = idSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Unknown promotion.");
  const ok = await mirrorPromotion(await createClient(), p.data.id);
  back(ok ? undefined : "Stripe did not accept it. Nothing is usable yet. Please try again.", ok ? "Sent to Stripe. The promotion is now usable." : undefined);
}

type Needs = { id: string; code: string; name: string; kind: "percent" | "fixed"; percent_off: number | null; amount_off_cents: number | null; applies_to: "recurring" | "setup" | "both";
  duration: "once" | "repeating" | "forever"; duration_months: number | null; max_redemptions: number | null; expires_at: string | null; plan_keys: string[] | null; stripe_customer: string | null };

async function mirrorPromotion(supabase: Awaited<ReturnType<typeof createClient>>, id: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("platform_promotion_needs", { p_id: id });
  if (error) { if (/authenticator code again/i.test(error.message)) back("reauth"); return false; }
  const n = data as Needs;
  const admin = adminClient();
  try {
    // Which Stripe products the discount may touch: the plan products (recurring) and/or the setup fee product, narrowed by plan.
    const plans = n.plan_keys ?? ["starter", "professional", "business"];
    const ids: string[] = [];
    const restricted = n.applies_to !== "both" || n.plan_keys !== null;
    if (restricted) {
      for (const plan of plans) for (const kind of (n.applies_to === "recurring" ? ["plan"] : n.applies_to === "setup" ? ["setup"] : ["plan", "setup"]) as ("plan" | "setup")[]) {
        const { data: prod } = await admin.rpc("stripe_product_for", { p_plan: plan, p_kind: kind, p_livemode: false });
        if (typeof prod === "string" && prod) ids.push(prod);
      }
      if (ids.length === 0) back("Create the Stripe prices for the plans first, so the discount can be limited to them.");
    }
    const coupon = await createCoupon({
      name: n.name, kind: n.kind, percentOff: n.percent_off, amountOffCents: n.amount_off_cents, duration: n.duration, durationMonths: n.duration_months,
      productIds: restricted ? ids : null, promotionId: n.id, idempotencyKey: createHash("sha256").update(`coupon|${n.id}`).digest("hex").slice(0, 48),
    });
    const promo = await createPromotionCode({
      couponId: coupon.id, code: n.code, maxRedemptions: n.max_redemptions, expiresAt: n.expires_at ? new Date(n.expires_at) : null, customerId: n.stripe_customer,
      idempotencyKey: createHash("sha256").update(`promo|${n.id}`).digest("hex").slice(0, 48),
    });
    const { error: recordError } = await admin.rpc("record_promotion_stripe", { p_id: n.id, p_coupon: coupon.id, p_promo: promo.id });
    if (recordError) { logServerError("promotion_record_failed", recordError); return false; }
    return true;
  } catch (e) {
    if (e instanceof StripeError && e.code === "test_mode_only") back("Promotions are only created with a Stripe test key. Live ones need the owner's separate approval.");
    logServerError("promotion_stripe_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e);
    return false;
  }
}

const disableSchema = idSchema.extend({ reason: z.string().trim().min(5).max(300) });

/** Disabling takes effect here at once; Stripe's code is switched off right after (and again if that fails, by pressing the button once more). */
export async function disablePromotionAction(formData: FormData) {
  const p = disableSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_promotion_disable", { p_id: p.data.id, p_reason: p.data.reason });
  if (error) { if (promoMessage(error.message).startsWith("Something")) logServerError("promotion_disable_failed", error); back(promoMessage(error.message)); }
  if (typeof data === "string" && data) {
    try { await deactivatePromotionCode(data); }
    catch (e) { logServerError("promotion_deactivate_failed", e instanceof StripeError ? { code: e.code, message: `stripe ${e.status}` } : e); back("Disabled here, so it can no longer be used in AssetTap, but Stripe's code could not be switched off. Tell the owner."); }
  }
  back(undefined, "Disabled. It can no longer be used.");
}
