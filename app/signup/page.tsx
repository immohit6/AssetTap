import { AccountFrame } from "@/components/AccountFrame";
import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "@/components/AuthForm";
import { parseIntentParams } from "@/lib/billing/plans";
import { planSummary } from "@/lib/billing/catalogue";
import { signUpAction } from "../auth-actions";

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
          {summary} You choose a plan and pay after confirming your email.
        </p>
      )}
      <p className="mb-4 text-sm text-slate-700">
        We use your details to create and secure your account. Read the draft <Link href="/privacy" className="font-semibold underline">Privacy policy</Link> and <Link href="/terms" className="font-semibold underline">Terms of service</Link>.
      </p>
      <AuthForm mode="signup" action={signUpAction} hidden={choice ? { plan: choice.plan, interval: choice.interval } : undefined} />
    </AccountFrame>
  );
}
