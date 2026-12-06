import type { Metadata } from "next";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { platformWhen, requirePlatform } from "@/lib/platform";

export const metadata: Metadata = { title: "Customers", robots: { index: false, follow: false } };

interface Contact {
  user_id: string; email: string; full_name: string; phone: string; organisation_hint: string; email_confirmed: boolean;
  signed_up_at: string; org_name: string | null; role: string | null; billing_status: string; plan_key: string | null;
}

const STAGE: Record<string, { label: string; tone: "info" | "warning" | "success" | "neutral" | "danger" }> = {
  no_organisation: { label: "Signed up, no organisation yet", tone: "warning" },
  incomplete: { label: "Awaiting payment", tone: "warning" },
  trialing: { label: "Legacy trial", tone: "info" },
  active: { label: "Paying", tone: "success" },
  past_due: { label: "Payment overdue", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  suspended: { label: "Suspended", tone: "danger" },
  none: { label: "Pilot / complimentary", tone: "info" },
};

/** Sign-up contact list for follow-up calls. Platform staff only; each view is logged. */
export default async function CustomersPage() {
  const { supabase } = await requirePlatform("view_customers");
  const { data, error } = await supabase.rpc("platform_customer_contacts");
  if (error) return <Alert tone="danger">Could not load customers. Please try again.</Alert>;
  const rows = (data ?? []) as Contact[];
  const followUp = rows.filter((r) => r.billing_status === "no_organisation" || r.billing_status === "incomplete").length;
  return (
    <>
      <PageHeader title="Customers" intro={`Everyone who has signed up, with the contact details they gave, newest first. ${followUp} may need a follow-up call (no organisation yet, or not paid). Each view of this page is logged. Use these details only to help the customer with AssetTap.`} />
      {rows.length === 0 ? <EmptyState title="No customer sign-ups yet" /> : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-left text-sm">
              <caption className="sr-only">Customer sign-ups and contact details</caption>
              <thead><tr className="border-b border-slate-300 text-slate-700">
                <th scope="col" className="py-2 pr-3">Name</th><th scope="col" className="pr-3">Phone</th><th scope="col" className="pr-3">Email</th>
                <th scope="col" className="pr-3">Organisation</th><th scope="col" className="pr-3">Stage</th><th scope="col">Signed up</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => {
                  const stage = STAGE[r.billing_status] ?? { label: r.billing_status, tone: "neutral" as const };
                  return (
                    <tr key={r.user_id} className="border-b border-slate-200 align-top">
                      <th scope="row" className="py-2 pr-3 font-medium">{r.full_name || "—"}</th>
                      <td className="pr-3">{r.phone ? <a className="underline" href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>{r.phone}</a> : "—"}</td>
                      <td className="pr-3"><a className="underline break-all" href={`mailto:${r.email}`}>{r.email}</a>{!r.email_confirmed && <span className="block text-xs text-amber-800">Email not confirmed</span>}</td>
                      <td className="pr-3">{r.org_name ?? (r.organisation_hint || "—")}{r.role && <span className="block text-xs text-slate-600">{r.role.replace(/_/g, " ")}{r.plan_key ? ` · ${r.plan_key}` : ""}</span>}</td>
                      <td className="pr-3"><Badge tone={stage.tone}>{stage.label}</Badge></td>
                      <td className="text-slate-700">{platformWhen(r.signed_up_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
