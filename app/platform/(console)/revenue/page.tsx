import type { Metadata } from "next";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { keyIsLive } from "@/lib/billing/pricing";
import { platformWhen, requirePlatform } from "@/lib/platform";

export const metadata: Metadata = { title: "Revenue", robots: { index: false, follow: false } };

interface Overview {
  livemode: boolean; month_collected_cents: number; month_refunded_cents: number; month_failed_count: number;
  last30_collected_cents: number; last30_refunded_cents: number; paying_customers: number; mrr_cents: number;
  recent: { at: string; kind: "payment" | "failed" | "refund"; amount_cents: number; org_name: string | null }[];
}
const money = (c: number) => `$${(c / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const KIND = { payment: { label: "Paid", tone: "success" }, failed: { label: "Payment failed", tone: "danger" }, refund: { label: "Refunded", tone: "warning" } } as const;

/** What has actually been paid and refunded, from Stripe's own confirmations. Platform owners only. Test and live money are never mixed. */
export default async function RevenuePage() {
  const { supabase } = await requirePlatform("owner");
  const live = keyIsLive();
  const { data, error } = await supabase.rpc("platform_revenue_overview", { p_livemode: live });
  if (error || !data) return <Alert tone="danger">Could not load revenue. Please try again.</Alert>;
  const o = data as Overview;
  const stat = (label: string, value: string) => <div className="rounded-lg border border-slate-200 bg-white p-4"><p className="text-sm text-slate-600">{label}</p><p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p></div>;
  return (
    <>
      <PageHeader title="Revenue" intro={`Showing ${live ? "live" : "TEST"} money only. Amounts paid and refunded include GST, as Stripe reports them. Monthly recurring revenue is before GST and uses each customer's own price, so it ignores one-off discounts.`} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {stat("Collected this month", money(o.month_collected_cents))}
        {stat("Refunded this month", money(o.month_refunded_cents))}
        {stat("Failed payments this month", String(o.month_failed_count))}
        {stat("Collected, last 30 days", money(o.last30_collected_cents))}
        {stat("Refunded, last 30 days", money(o.last30_refunded_cents))}
        {stat(`Monthly recurring revenue (${o.paying_customers} paying)`, money(o.mrr_cents))}
      </div>
      <div className="mt-6">
        <Card title="Recent payments, failures and refunds">
          {o.recent.length === 0 ? <p className="text-sm text-slate-700">Nothing yet. Payments appear here a moment after Stripe confirms them.</p> : (
            <ul className="divide-y divide-slate-200">
              {o.recent.map((r, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span><Badge tone={KIND[r.kind].tone}>{KIND[r.kind].label}</Badge> <span className="ml-2 text-slate-900">{r.org_name ?? "A deleted customer"}</span></span>
                  <span className="text-slate-700">{money(r.amount_cents)} · {platformWhen(r.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
