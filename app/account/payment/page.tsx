import { BrandWordmark } from "@/components/BrandWordmark";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActivationCard } from "@/components/ActivationCard";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Alert } from "@/components/ui";
import { getAccount } from "@/lib/account";
import { needsPaymentPage } from "@/lib/billing/ended";
import { errorMessage, isApiCode } from "@/lib/billing/api";
import { loadOwner } from "@/lib/billing/checkout";
import { loadCatalogue } from "@/lib/billing/catalogue";
import { currentBillingMode } from "@/lib/billing/pricing";
import { getContacts } from "@/lib/company";
import { logoutAction } from "../../auth-actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Complete payment", robots: { index: false, follow: false } };

/**
 * The only screen an unpaid organisation can use. It shows the plan, the one-time setup fee (when the owner has set one) and a
 * "Complete payment" button. Returning from checkout is never treated as paid: the page waits for the provider's signed event.
 */
export default async function PaymentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const { supabase, user, state } = await getAccount();
  if (!user) redirect("/login");
  if (!state?.has_org) redirect(state?.platform_staff_listed ? "/platform" : "/onboarding");
  if (!needsPaymentPage(state)) redirect("/manage");
  const problem = isApiCode(q.problem) ? errorMessage(q.problem) : null;
  const SUPPORT_EMAIL = (await getContacts()).support;

  const shell = (body: React.ReactNode) => (
    <div className="public-account min-h-screen">
      <header className="brand-masthead">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 px-5 py-2 sm:px-8">
          <BrandWordmark href="/" />
          <form action={logoutAction}><button className="min-h-11 text-sm font-semibold underline underline-offset-4">Log out</button></form>
        </div>
      </header>
      <main id="main" className="reading-page mx-auto max-w-5xl px-4 py-7 sm:px-8 sm:py-11">
        <div className="mb-6 max-w-2xl">
          <h1 className="text-3xl font-extrabold tracking-tight text-brand-900 sm:text-5xl">Complete your payment</h1>
          <p className="mt-2 text-slate-700">Review your subscription before you pay securely through Stripe.</p>
        </div>
        {body}
        <p className="mt-6 text-sm text-slate-700">Questions about payment? Email <a className="font-semibold underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
        <nav aria-label="Legal documents" className="mt-2 flex flex-wrap gap-x-4 text-sm">
          <Link href="/privacy" className="inline-flex min-h-11 items-center font-semibold underline">Privacy policy (draft)</Link>
          <Link href="/terms" className="inline-flex min-h-11 items-center font-semibold underline">Terms of service (draft)</Link>
        </nav>
      </main>
    </div>
  );

  if (!state.can_bill) {
    return shell(<Alert tone="info">Your organisation&apos;s account owner can complete payment. Ask them to sign in and review the subscription. Until the subscription is active again, staff cannot collect equipment, and returns stop after the 7 day wind-down.</Alert>);
  }
  const who = await loadOwner(supabase);
  const mode = await currentBillingMode();
  const catalogue = mode === "enquiry" ? null : await loadCatalogue();
  const waiting = q.checkout === "return" || (who.ok && who.owner.status.state === "processing");
  return shell(
    <>
      {problem && <Alert tone="danger" className="mb-4">{problem}</Alert>}
      {q.checkout === "cancelled" && <Alert tone="info" className="mb-4">Payment was cancelled. Nothing was charged. You can try again whenever you&apos;re ready.</Alert>}
      {waiting && (
        <Alert tone="info" className="mb-4">
          Thanks. We&apos;re waiting for the payment provider to confirm your payment. This page refreshes by itself and opens your account as soon as it is confirmed, usually within a minute.
          If your card was declined, choose your plan again below to retry.
        </Alert>
      )}
      {waiting && <AutoRefresh everyMs={5000} />}
      {who.ok ? (
        <ActivationCard act={who.owner.status} mode={mode} catalogue={catalogue} justReturned={q.checkout === "return"} />
      ) : <Alert tone="danger">We couldn&apos;t load your plan. Please refresh the page.</Alert>}
    </>,
  );
}
