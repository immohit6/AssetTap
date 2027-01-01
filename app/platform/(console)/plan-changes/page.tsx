import type { Metadata } from "next";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { platformWhen, requirePlatform } from "@/lib/platform";
import { describePlanChange, signedMoney } from "@/lib/billing/plan-change-amounts";

export const metadata: Metadata = { title: "Plan changes", robots: { index: false, follow: false } };

type Asset = { name: string };
interface Change {
  id: string; org_name: string; old_plan: string; new_plan: string; old_interval: string | null; new_interval: string | null;
  direction: "upgrade" | "downgrade" | "change"; old_price_cents: number; new_price_cents: number; quantity: number;
  monthly_revenue_change_cents: number; effective_at: string; source: string; requester_email: string | null; reason: string | null;
  affected: { facilities?: { name: string; paused: Asset[]; reactivated: Asset[]; paused_but_out: Asset[] }[] }; emailed: boolean;
}
const SOURCE: Record<string, string> = { in_app: "In Asset Tap", provider: "Stripe portal", operator: "Asset Tap admin" };

/** Every customer's plan changes, with prices, revenue change and affected items. AssetTap owners only. */
export default async function PlanChangesPage() {
  const { supabase } = await requirePlatform("owner");
  const { data, error } = await supabase.rpc("platform_plan_changes", { p_limit: 200 });
  if (error) return <Alert tone="danger">Could not load plan changes. Please try again.</Alert>;
  const rows = (data ?? []) as Change[];
  const net = rows.reduce((t, r) => t + r.monthly_revenue_change_cents, 0);
  return (
    <>
      <PageHeader title="Plan changes" intro={`Upgrades and downgrades across all customers, newest first. Prices are per facility, exclude GST, and are before any Stripe proration or discount. "Monthly income change" is how much more or less that customer pays you each month than before, with yearly prices divided by 12. Net monthly income change over this list: ${signedMoney(net)}.`} />
      {rows.length === 0 ? <EmptyState title="No plan changes yet" /> : (
        <ul className="grid gap-3">
          {rows.map((r) => {
            const facilities = r.affected.facilities ?? [];
            const paused = facilities.reduce((t, f) => t + f.paused.length, 0);
            const back = facilities.reduce((t, f) => t + f.reactivated.length, 0);
            const out = facilities.flatMap((f) => f.paused_but_out);
            const d = describePlanChange(r);
            return (
              <li key={r.id}>
                <Card>
                  <p className="font-semibold">{r.org_name}: {r.old_plan} to {r.new_plan}{r.new_interval ? ` (${r.new_interval})` : ""}{" "}
                    <Badge tone={r.direction === "downgrade" ? "warning" : "success"}>{r.direction}</Badge>{" "}
                    {!r.emailed && <Badge tone="neutral">E-mail not sent yet</Badge>}
                  </p>
                  <p className="text-sm text-slate-700">{platformWhen(r.effective_at)} · {SOURCE[r.source] ?? r.source}{r.requester_email ? ` · ${r.requester_email}` : ""} · {facilities.map((f) => f.name).join(", ")}</p>
                  <p className="mt-1">{d.prices} · {d.facilities}</p>
                  <p>Monthly income change: <strong>{d.change}</strong> <span className="text-sm text-slate-700">({d.workings})</span></p>
                  {(paused > 0 || back > 0) && <p className="text-sm">{paused ? `${paused} paused` : ""}{paused && back ? ", " : ""}{back ? `${back} reactivated` : ""}{out.length ? `; still out: ${out.map((a) => a.name).join(", ")}` : ""}</p>}
                  {r.reason && <p className="text-sm">Reason: {r.reason}</p>}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
