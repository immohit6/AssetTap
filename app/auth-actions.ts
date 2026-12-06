"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { serverEnv } from "@/lib/env";
import type { FormState } from "@/lib/form-state";
import { loginSchema, signUpSchema } from "@/lib/validators";
import { makeIntent, parseIntentParams } from "@/lib/billing/plans";

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Enter your email and password." };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: "Email or password is incorrect." };
  redirect("/manage"); // the manager pages send anyone who still owes a second step on to /mfa
}

export async function signUpAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your details." };
  // The website's plan choice is only a hint, kept with the new account through e-mail verification. Anything off the allow-list is dropped.
  const choice = parseIntentParams(formData.get("plan"), formData.get("interval"));
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email, password: parsed.data.password,
    options: { emailRedirectTo: `${serverEnv().APP_URL}/login`, ...(choice ? { data: { plan_intent: makeIntent(choice) } } : {}) },
  });
  if (error) return { error: "We couldn't create that account. If you already have one, log in instead." };
  if (data.session) redirect("/onboarding");
  return { message: "Check your email for a confirmation link, then log in." };
}

export async function logoutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
