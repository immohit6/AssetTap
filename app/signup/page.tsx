import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import { AuthForm } from "@/components/AuthForm";
import { parseIntentParams } from "@/lib/billing/plans";
import { planSummary } from "@/lib/billing/catalogue";
import { signUpAction } from "../auth-actions";
import { loadConsentOptions } from "@/lib/consent";

export const metadata: Metadata = { title: "Create manager account" };
export const dynamic = "force-dynamic";

/** /signup?plan=<starter|professional|business>&interval=<monthly|annual>. The plan is a hint only: it never charges or activates anything. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const choice = parseIntentParams(q.plan, q.interval);
  const summary = choice ? await planSummary(choice.plan, choice.interval) : null;
  return (
    <AccountFrame title="Create manager account">
      {summary && (
        <p className="mb-4 rounded-lg bg-brand-50 p-3 text-center font-medium text-brand-900" role="note">
          {summary} After you confirm your email you go straight to payment. We ask for your organisation details once it is confirmed.
        </p>
      )}
      <p className="mb-4 text-sm text-slate-700">
        We use your details to create and secure your account.
      </p>
      <AuthForm mode="signup" action={signUpAction} consent={await loadConsentOptions()} hidden={choice ? { plan: choice.plan, interval: choice.interval } : undefined} />
    </AccountFrame>
  );
}
