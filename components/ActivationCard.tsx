import { capacityLabel } from "@/lib/billing/public-catalogue";
import { Alert, Card } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { checkoutAction, portalAction } from "@/app/manage/billing/actions";
import type { ActivationStatus } from "@/lib/billing/checkout";
import type { BillingMode } from "@/lib/billing/readiness";

interface CatalogueForCard { plans: { key: string; name: string; monthly_cents: number; annual_cents: number; setup_fee_cents?: number; active_assets_per_facility: number | null }[] }

const STATE_LINE: Record<string, string> = {
  payment_required: "Your AssetTap subscription is not active. Please complete your payment to access your account.",
  processing: "We are waiting for the payment provider to confirm your subscription. Your plan changes only once it is confirmed, usually within a minute. Refresh this page to check.",
  active: "Your subscription is active.",
  past_due_grace: "The last payment did not go through. Everything keeps working while you update your payment details.",
  past_due_restricted: "The last payment did not go through, so nothing new can be added until it is fixed. Collecting and returning equipment still works.",
  cancelled: "The subscription has ended. Your records are kept and collecting and returning still work.",
  suspended: "This organisation is suspended. Please contact AssetTap support.",
  pilot: "This organisation is on an approved free pilot.",
};
const date = (v: string | null) => (v ? new Date(v).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" }) : null);
const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;

export function ActivationCard({ act, mode, catalogue, justReturned, setupFeeNote }: { act: ActivationStatus; mode: BillingMode; catalogue: CatalogueForCard | null; justReturned: boolean; setupFeeNote?: string | null }) {
  const subscribed = act.has_payment_account && ["active", "past_due_grace", "past_due_restricted"].includes(act.state);
  // Coming back from checkout never counts as paid: until the provider's confirmation is applied, say so.
  const line = STATE_LINE[justReturned && act.state !== "active" ? "processing" : act.state] ?? "";
  return (
    <Card title="Activation" className="mb-6">
      <p className="text-slate-700">{line}</p>
      {act.grace_ends_at && act.state === "past_due_grace" && <p className="mt-2 font-medium">Please fix payment by {date(act.grace_ends_at)}.</p>}
      <ul className="mt-3 space-y-1 text-slate-700">
        {act.facilities.map((f) => <li key={f.id}>{f.name}: {f.plan_name}, {f.active_assets} of {f.asset_limit ?? "unlimited"} active items</li>)}
      </ul>
      {mode === "enquiry" && <p className="mt-3 text-slate-700">Online purchase is not switched on yet. Contact AssetTap to arrange your plan.</p>}
      {mode !== "enquiry" && catalogue && !subscribed && (
        <div className="mt-4">
          {mode === "test" && <Alert tone="info" className="mb-3">Test mode: no real money is taken. Use Stripe test cards only.</Alert>}
          <ul className="grid gap-3 sm:grid-cols-3">
            {catalogue.plans.map((p) => (
              <li key={p.key} className="rounded-lg border border-slate-200 p-3">
                <p className="font-semibold">{p.name}</p>
                <p className="text-sm text-slate-700">{capacityLabel(p)}, unlimited staff</p>
                {act.setup_fee_due && (p.setup_fee_cents ?? 0) > 0 && <p className="text-sm text-slate-700">Plus a one-time setup fee of {dollars(p.setup_fee_cents ?? 0)} + GST on your first payment</p>}
                <form action={checkoutAction} className="mt-2 grid gap-2">
                  <input type="hidden" name="plan" value={p.key} />
                  <div>
                    <label htmlFor={`code-${p.key}`} className="label">Promotion code (optional)</label>
                    <input id={`code-${p.key}`} name="promotion_code" maxLength={30} autoComplete="off" autoCapitalize="characters" className="field" />
                  </div>
                  {(["monthly", "annual"] as const).map((interval) => (
                    <SubmitButton key={interval} name="interval" value={interval} pendingText="Opening secure checkout…" className={`btn w-full ${act.plan_key === p.key && act.interval === interval ? "btn-primary" : "btn-secondary"}`}>
                      {act.state === "payment_required" || act.state === "processing" ? "Complete payment: " : ""}{interval === "monthly" ? `${dollars(p.monthly_cents)} a month` : `${dollars(p.annual_cents)} a year`}
                    </SubmitButton>
                  ))}
                </form>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-slate-600">Prices are per facility and exclude GST. {setupFeeNote ?? ""} You can cancel at any time and your records are kept.</p>
        </div>
      )}
      {mode !== "enquiry" && act.has_payment_account && (
        <form action={portalAction} className="mt-4"><SubmitButton pendingText="Opening…" className="btn btn-secondary">Manage payment details and invoices</SubmitButton></form>
      )}
    </Card>
  );
}
