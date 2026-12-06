import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OnboardingForm } from "@/components/OnboardingForm";
import { createClient } from "@/lib/supabase/server";
import { readIntent } from "@/lib/billing/plans";
import { planSummary } from "@/lib/billing/catalogue";

export const metadata: Metadata = { title: "Set up your facility" };

export default async function OnboardingPage() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: m } = await supabase.from("memberships").select("org_id").limit(1).maybeSingle();
  if (m) redirect("/manage");
  const intent = readIntent(auth.user.user_metadata?.plan_intent);
  const summary = await planSummary(intent.plan, intent.interval);
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-12">
      <h1 className="mb-2 text-center text-2xl font-bold">Welcome to AssetTap</h1>
      <p className="mb-6 text-center text-slate-700">Two quick details and you can start adding equipment.</p>
      {summary && <p className="mb-4 rounded-lg bg-brand-50 p-3 text-center font-medium text-brand-900" role="note">{summary} No card is needed.</p>}
      <OnboardingForm />
    </main>
  );
}
