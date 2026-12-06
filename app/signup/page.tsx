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
    <main id="main" className="mx-auto max-w-sm px-4 py-12">
      <p className="mb-6 text-center"><Link href="/" className="text-xl font-bold text-brand-700">AssetTap</Link></p>
      <h1 className="mb-4 text-center text-2xl font-bold">Create manager account</h1>
      {summary && (
        <p className="mb-4 rounded-lg bg-brand-50 p-3 text-center font-medium text-brand-900" role="note">
          {summary} No card is needed to start. You can change plan at any time.
        </p>
      )}
      <AuthForm mode="signup" action={signUpAction} hidden={choice ? { plan: choice.plan, interval: choice.interval } : undefined} />
    </main>
  );
}
