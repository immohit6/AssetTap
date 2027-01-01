import { Alert, Card } from "@/components/ui";
import { CheckoutReview, type CheckoutPlan } from "@/components/CheckoutReview";
import type { CustomerConsentOptions } from "@/components/CustomerConsent";
import { SubmitButton } from "@/components/SubmitButton";
import { portalAction } from "@/app/manage/billing/actions";
import { isPlan, type ActivationStatus } from "@/lib/billing/checkout";
import { resolveSetupPriceId } from "@/lib/billing/pricing";
import type { BillingMode } from "@/lib/billing/readiness";
import { getContacts } from "@/lib/company";
import { loadConsentOptions } from "@/lib/consent";
import { createClient } from "@/lib/supabase/server";

interface CatalogueForCard { plans: (Omit<CheckoutPlan, "setupFeeCents"> & { setup_fee_cents?: number })[] }

const STATE_LINE: Record<ActivationStatus["state"], string> = {
  payment_required: "Choose your plan and review the cost before you pay.",
  processing: "We’re waiting for Stripe to confirm your payment. Your account opens once payment is confirmed.",
  active: "Your subscription is active.",
  past_due_grace: "Your last payment didn’t go through. Equipment collection and returns still work while you update your payment details.",
  past_due_restricted: "Your last payment didn’t go through. Staff can still collect and return equipment while you fix the payment.",
  cancelled: "Your subscription has ended. Your records are kept. Staff cannot collect equipment, and returns stop 7 days after it ended. Choose a plan below to start again and everything works straight away.",
  suspended: "Your account is suspended. Staff cannot collect equipment, and returns stop 7 days after the suspension. Contact Asset Tap support for help reopening your account.",
  pilot: "Your organisation is on an approved pilot.",
};
const date = (value: string) => new Date(value).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });

export async function ActivationCard({ act, mode, catalogue, justReturned, consent }: { act: ActivationStatus; mode: BillingMode; catalogue: CatalogueForCard | null; justReturned: boolean; consent?: CustomerConsentOptions }) {
  const SUPPORT_EMAIL = (await getContacts()).support;   // the owner's support address (Company details), or the built-in one
  const consentOptions = consent ?? await loadConsentOptions(await createClient());   // what the agreement boxes offer (versions in force come from the database)
  const checkoutAllowed = ["payment_required", "processing", "cancelled"].includes(act.state);
  const waiting = justReturned && act.state !== "active";
  const plans: CheckoutPlan[] = mode !== "enquiry" && checkoutAllowed && catalogue
    ? await Promise.all(catalogue.plans.flatMap((plan) => {
        if (!isPlan(plan.key)) return [];
        const key = plan.key;
        return [Promise.resolve(act.setup_fee_due ? resolveSetupPriceId(key) : null).then((priceId) => ({
          ...plan, setupFeeCents: priceId ? (plan.setup_fee_cents || null) : 0,
        }))];
      }))
    : [];
  const paymentProblem = ["past_due_grace", "past_due_restricted"].includes(act.state);
  return (
    <Card title={checkoutAllowed ? "Review your subscription" : "Payment details"} className="mb-6 p-5 sm:p-6">
      <p className="text-slate-700">{STATE_LINE[waiting ? "processing" : act.state]}</p>
      {act.grace_ends_at && act.state === "past_due_grace" && <p className="mt-2 font-medium">Please fix payment by {date(act.grace_ends_at)}.</p>}
      {!checkoutAllowed && (
        <ul className="mt-3 space-y-1 text-sm text-slate-700">
          {act.facilities.map((facility) => <li key={facility.id}>{facility.name}: {facility.plan_name}, {facility.active_assets} of {facility.asset_limit ?? "unlimited"} active items</li>)}
        </ul>
      )}
      {checkoutAllowed && mode === "enquiry" && <p className="mt-3 text-slate-700">Online payment is unavailable. <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>Contact Asset Tap</a> to arrange your plan.</p>}
      {checkoutAllowed && mode !== "enquiry" && !plans.length && <Alert tone="warning" className="mt-4">We couldn’t load the plans you can pay for. Refresh the page or <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>contact Asset Tap</a>.</Alert>}
      {plans.length > 0 && (
        <>
          {mode === "test" && <Alert tone="info" className="mt-4">Test checkout. Use a Stripe test card. No real payment is taken.</Alert>}
          <CheckoutReview plans={plans} currentPlan={act.plan_key} currentInterval={act.interval} facilities={Math.max(1, act.facilities.length)} consent={consentOptions} />
        </>
      )}
      {mode !== "enquiry" && act.has_payment_account && act.state !== "suspended" && (
        <form action={portalAction} className="mt-4">
          <SubmitButton pendingText="Opening Stripe…" className={`btn ${paymentProblem ? "btn-primary" : "btn-secondary"}`}>
            {paymentProblem ? "Update payment details" : "Manage payment details and invoices"}
          </SubmitButton>
        </form>
      )}
      {(act.state === "suspended" || (paymentProblem && (mode === "enquiry" || !act.has_payment_account))) &&
        <a className="btn btn-secondary mt-4" href={`mailto:${SUPPORT_EMAIL}`}>Contact Asset Tap support</a>}
    </Card>
  );
}
