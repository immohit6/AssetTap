import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OnboardingForm } from "@/components/OnboardingForm";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Set up your facility" };

export default async function OnboardingPage() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data: m } = await supabase.from("memberships").select("org_id").limit(1).maybeSingle();
  if (m) redirect("/manage");
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-12">
      <h1 className="mb-2 text-center text-2xl font-bold">Welcome to AssetTap</h1>
      <p className="mb-6 text-center text-slate-700">Two quick details and you can start adding equipment.</p>
      <OnboardingForm />
    </main>
  );
}
