"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logServerError } from "@/lib/log";

const PATH = "/platform/features";

/** The database writes these messages for people; anything else becomes a generic one (never raw errors). */
const KNOWN = [/Give a reason/, /Unknown feature/, /already /, /core feature/, /public plan/, /needs another feature/, /An available feature needs/, /Give the feature a name/,
  /Describe the feature/, /Give a category/, /loop back/, /cannot depend on itself/, /at most 10/, /missing what it now needs/, /Not authorised/];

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
const STATES = ["development", "internal_testing", "pilot", "available", "deprecated", "disabled"] as const;

const stateSchema = z.object({ feature: KEY, state: z.enum(STATES), reason: z.string().trim().min(5).max(300) });

export async function setFeatureStateAction(formData: FormData) {
  const p = stateSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Choose a state and give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_feature_set_state", { p_feature: p.data.feature, p_state: p.data.state, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("feature_state_failed", error); back(message(error.message)); }
  back(undefined, "The feature's state is changed. This is recorded in its history.");
}

const editSchema = z.object({ feature: KEY, name: z.string().trim().min(2).max(60), description: z.string().trim().min(5).max(200), category: z.string().trim().min(2).max(40) });

export async function editFeatureAction(formData: FormData) {
  const p = editSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) back("Check the name (2 to 60 characters), description (5 to 200) and category (2 to 40).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_feature_edit", { p_feature: p.data.feature, p_name: p.data.name, p_description: p.data.description, p_category: p.data.category });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("feature_edit_failed", error); back(message(error.message)); }
  back(undefined, "The feature's wording is saved.");
}

const depsSchema = z.object({ feature: KEY, requires: z.array(KEY).max(10), reason: z.string().trim().min(5).max(300) });

export async function setFeatureDependenciesAction(formData: FormData) {
  const p = depsSchema.safeParse({ feature: formData.get("feature"), requires: formData.getAll("requires"), reason: formData.get("reason") });
  if (!p.success) back("Choose up to 10 features and give a reason (5 to 300 characters).");
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_feature_set_dependencies", { p_feature: p.data.feature, p_requires: p.data.requires, p_reason: p.data.reason });
  if (error) { if (message(error.message).startsWith("Something")) logServerError("feature_deps_failed", error); back(message(error.message)); }
  back(undefined, "What this feature needs is saved.");
}
