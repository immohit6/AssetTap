import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OnboardingForm } from "@/components/OnboardingForm";
import { getAccount, firstName } from "@/lib/account";
import { readIntent } from "@/lib/billing/plans";
import { planSummary } from "@/lib/billing/catalogue";

export const metadata: Metadata = { title: "Set up your facility" };

export default async function OnboardingPage() {
  const { user, state } = await getAccount();
  if (!user) redirect("/login");
  if (state?.platform_staff_listed) redirect("/platform");
  if (state?.has_org) redirect(state.operational ? "/manage" : "/account/payment");   // resuming: never a second organisation
  const intent = readIntent(user.user_metadata?.plan_intent);
  const name = firstName(user.user_metadata);
  const summary = await planSummary(intent.plan, intent.interval);
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-12">
      <h1 className="mb-2 text-center text-2xl font-bold">{name ? `Thanks, ${name}. Let's set up your account` : "Let's set up your account"}</h1>
      <p className="mb-2 text-center text-slate-700">Step 1 of 2: tell us your organisation and first facility. Step 2: pay securely online.</p>
      <p className="mb-6 text-center text-sm text-slate-600">Your account opens as soon as the payment is confirmed.</p>
      {summary && <p className="mb-4 rounded-lg bg-brand-50 p-3 text-center font-medium text-brand-900" role="note">{summary}</p>}
      <OnboardingForm />
    </main>
  );
}
