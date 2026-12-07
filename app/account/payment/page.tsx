import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActivationCard } from "@/components/ActivationCard";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Alert } from "@/components/ui";
import { getAccount } from "@/lib/account";
import { errorMessage, type ApiCode } from "@/lib/billing/api";
import { loadOwner } from "@/lib/billing/checkout";
import { loadCatalogue } from "@/lib/billing/catalogue";
import { currentBillingMode } from "@/lib/billing/pricing";
import { SUPPORT_EMAIL } from "@/lib/site";
import { logoutAction } from "../../auth-actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Complete payment", robots: { index: false, follow: false } };

const PROBLEMS = new Set<string>(["unauthenticated", "forbidden", "bad_origin", "bad_request", "invalid_plan", "checkout_unavailable", "already_subscribed", "no_payment_account", "provider_error", "server_error"]);

/**
 * The only screen an unpaid organisation can use. It shows the plan, the one-time setup fee (when the owner has set one) and a
 * "Complete payment" button. Returning from checkout is never treated as paid: the page waits for the provider's signed event.
 */
export default async function PaymentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const { supabase, user, state } = await getAccount();
  if (!user) redirect("/login");
  if (!state?.has_org) redirect(state?.platform_staff_listed ? "/platform" : "/onboarding");
  if (state.operational) redirect("/manage");
  const problem = q.problem && PROBLEMS.has(q.problem) ? errorMessage(q.problem as ApiCode) : null;

  const shell = (body: React.ReactNode) => (
    <main id="main" className="mx-auto max-w-3xl px-4 py-10">
      <p className="mb-6"><Link href="/" className="text-xl font-bold text-brand-700">AssetTap</Link></p>
      <h1 className="mb-2 text-2xl font-bold">Complete your payment</h1>
      <Alert tone="warning" className="mb-4">Your AssetTap subscription is not active. Please complete your payment to access your account.</Alert>
      {body}
      <p className="mt-6 text-sm text-slate-700">Questions about payment? Email <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      <form action={logoutAction} className="mt-4"><button className="underline text-sm text-slate-700">Log out</button></form>
    </main>
  );

  if (!state.can_bill) {
    return shell(<p className="text-slate-700">Only your organisation&apos;s account owner can pay. Please ask them to log in and complete the payment; you&apos;ll have access as soon as it is confirmed.</p>);
  }
  const who = await loadOwner(supabase);
  const mode = await currentBillingMode();
  const catalogue = mode === "enquiry" ? null : await loadCatalogue();
  const waiting = q.checkout === "return" || (who.ok && who.owner.status.state === "processing");
  const setupNote = who.ok && who.owner.status.setup_fee_due && catalogue?.plans.some((p) => (p.setup_fee_cents ?? 0) > 0) ? "The one-time setup fee shown with each plan is added to your first payment." : null;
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
        <ActivationCard act={who.owner.status} mode={mode} catalogue={catalogue} justReturned={q.checkout === "return"} setupFeeNote={setupNote} />
      ) : <Alert tone="danger">We couldn&apos;t load your plan. Please refresh the page.</Alert>}
    </>,
  );
}
