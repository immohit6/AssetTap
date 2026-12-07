"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";
import { dollarsToCents } from "@/lib/billing/money";

const PATH = "/platform/plans";

/** The database writes these messages for people; anything else becomes a generic one (never raw errors). */
const KNOWN = [/Give the plan a name/, /Give a reason/, /Unknown plan/, /letters or numbers/, /Too many plans/, /Only a custom plan/, /archived/, /limit is 1 to 100000/, /whole cents/,
  /cannot be lowered/, /always has everything/, /Unknown feature/, /needs .* as well/, /not available yet/, /not ready to be given/, /cannot be taken away/, /Customers are on this plan/,
  /not archived/, /every plan too/, /There are no public plans/, /Take it off a plan nobody/, /every public plan exactly once/, /Not authorised/];

function message(m: string | undefined): string {
  const text = m ?? "";
  if (/authenticator code again/i.test(text)) return "reauth";
  return KNOWN.some((r) => r.test(text)) ? text : "Something went wrong. Please try again.";
}

function back(error?: string, ok?: string): never {
  if (error === "reauth") redirect(`/platform/mfa?reauth=1&next=${encodeURIComponent(PATH)}`);
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : ok ? `${PATH}?ok=${encodeURIComponent(ok)}` : PATH);
}

const PLAN = z.string().regex(/^[a-z][a-z0-9_]{1,30}$/);
const REASON = z.string().trim().min(5).max(300);
const limit = z.string().trim().regex(/^\d{0,6}$/);
const toLimit = (s: string) => (s === "" ? null : Number(s));

const createSchema = z.object({ name: z.string().trim().min(3).max(40), copy_from: PLAN, reason: REASON });

export async function createPlanAction(formData: FormData) {
  const p = createSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give the plan a name (3 to 40 characters), choose a plan to copy and give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_plan_create", { p_name: p.data.name, p_copy_from: p.data.copy_from, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("plan_create_failed", error); back(message(error.message)); }
  back(undefined, `The plan is created as ${String(data)}. It is private: give it to a customer from their page.`);
}

const editSchema = z.object({
  plan: PLAN, name: z.string().trim().min(3).max(40), max_facilities: limit, max_assets: limit, max_staff: limit, max_kiosks: limit,
  monthly: z.string().trim().max(12), annual: z.string().trim().max(12), reason: REASON,
});

export async function updateCustomPlanAction(formData: FormData) {
  const p = editSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Check the name, the limits (whole numbers, or blank for unlimited) and the reason.");
  const monthly = dollarsToCents(p.data.monthly), annual = dollarsToCents(p.data.annual);
  if (monthly === null || annual === null) back("Enter prices in dollars, like 49 or 49.50.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_plan_update_custom", {
    p_plan: p.data.plan, p_name: p.data.name, p_max_facilities: toLimit(p.data.max_facilities), p_max_assets: toLimit(p.data.max_assets),
    p_max_staff: toLimit(p.data.max_staff), p_max_kiosks: toLimit(p.data.max_kiosks), p_monthly: monthly, p_annual: annual, p_reason: p.data.reason,
  });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("plan_update_failed", error); back(message(error.message)); }
  back(undefined, "The plan is saved.");
}

export async function setPlanFeaturesAction(formData: FormData) {
  const p = z.object({ plan: PLAN, features: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)).max(60), reason: REASON })
    .safeParse({ plan: formData.get("plan"), features: formData.getAll("features"), reason: formData.get("reason") });
  if (!p.success) back("Choose the features and give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_plan_set_features", { p_plan: p.data.plan, p_features: p.data.features, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("plan_features_failed", error); back(message(error.message)); }
  const r = data as { added?: string[]; removed?: string[] } | null;
  back(undefined, `Features saved: ${r?.added?.length ?? 0} added, ${r?.removed?.length ?? 0} removed.`);
}

/** "Included in every plan": ticks a feature on every public plan at once (and the website shows it). */
export async function setBaselineAction(formData: FormData) {
  const p = z.object({ features: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)).max(60), reason: REASON })
    .safeParse({ features: formData.getAll("features"), reason: formData.get("reason") });
  if (!p.success) back("Choose the features and give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_plan_set_baseline", { p_features: p.data.features, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("plan_baseline_failed", error); back(message(error.message)); }
  const r = data as { added?: string[]; removed?: string[] } | null;
  back(undefined, `Saved: ${r?.added?.length ?? 0} added to every plan, ${r?.removed?.length ?? 0} taken off every plan. The website now shows this.`);
}

export async function archivePlanAction(formData: FormData) {
  const p = z.object({ plan: PLAN, archived: z.enum(["true", "false"]), reason: REASON }).safeParse(Object.fromEntries(formData));
  if (!p.success) back("Give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_plan_archive", { p_plan: p.data.plan, p_archived: p.data.archived === "true", p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("plan_archive_failed", error); back(message(error.message)); }
  back(undefined, p.data.archived === "true" ? "The plan is archived." : "The plan is restored.");
}

/** Each public plan has a position box (1, 2, 3...). The order is the plans sorted by their number; the database checks every plan is listed once. */
export async function reorderPlansAction(formData: FormData) {
  const reason = REASON.safeParse(formData.get("reason"));
  if (!reason.success) back("Give a reason (5 to 300 characters).");
  const entries: { key: string; pos: number }[] = [];
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith("pos_")) continue;
    const key = PLAN.safeParse(name.slice(4)), pos = z.coerce.number().int().min(1).max(99).safeParse(value);
    if (!key.success || !pos.success) back("Give each plan a position from 1 to 99.");
    entries.push({ key: key.data, pos: pos.data });
  }
  if (new Set(entries.map((e) => e.pos)).size !== entries.length) back("Give each plan its own position.");
  const order = entries.sort((a, b) => a.pos - b.pos).map((e) => e.key);
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_plan_reorder", { p_order: order, p_reason: reason.data });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("plan_reorder_failed", error); back(message(error.message)); }
  back(undefined, "The order of the public plans is saved.");
}
