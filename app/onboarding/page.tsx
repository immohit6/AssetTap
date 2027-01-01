import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAccount } from "@/lib/account";
import { startPendingOrganisation } from "@/lib/onboarding";

export const metadata: Metadata = { title: "Setting up your account" };

/**
 * Pay first. A new customer who has confirmed their email is taken straight to payment: this page creates their (pending) organisation
 * and moves on. Their real organisation and facility names are asked for once the payment is confirmed (see /account/details).
 */
export default async function OnboardingPage() {
  const { supabase, user, state } = await getAccount();
  if (!user) redirect("/login");
  if (state?.platform_staff_listed) redirect("/platform");
  if (state?.has_org) redirect(state.operational ? "/manage" : "/account/payment");   // resuming: never a second organisation
  const result = await startPendingOrganisation(supabase, user.user_metadata?.plan_intent);
  if (result.ok) redirect("/account/payment");   // nothing opens until the first payment is confirmed
  return (
    <AccountFrame title="We could not set up your account">
      <p role="alert" className="mb-4 text-center font-medium text-red-700">{result.error}</p>
      <p className="text-center"><Link href="/onboarding" className="font-semibold underline underline-offset-4">Try again</Link></p>
    </AccountFrame>
  );
}
