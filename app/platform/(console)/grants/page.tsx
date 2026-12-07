import type { Metadata } from "next";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { requirePlatform } from "@/lib/platform";
import { Notice } from "../Notice";
import { endGrantAction, grantAccessAction } from "./actions";

export const metadata: Metadata = { title: "Extra access", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

interface Option { facility_id: string; facility_name: string; org_name: string; plan_name: string }
interface Grant { id: string; org_name: string; facility_name: string; kind: "feature" | "extra_assets"; feature_name: string | null; amount: number | null; reason: string; created_at: string; expires_at: string }
interface Feature { key: string; name: string; state: string }

const day = (iso: string) => new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

function dateLimits() {
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  return { tomorrow: at(1), farthest: at(399) };
}

/** Give one customer facility a feature outside its plan, or extra items, until a date. Platform owners only; needs a fresh authenticator code. */
export default async function GrantsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await requirePlatform("owner");
  const [optRes, grantRes, featRes] = await Promise.all([supabase.rpc("platform_facility_options"), supabase.rpc("platform_grants_list"), supabase.rpc("platform_features_overview")]);
  if (optRes.error || grantRes.error || featRes.error) return <Alert tone="danger">Could not load this page. Please try again.</Alert>;
  const options = (optRes.data ?? []) as Option[];
  const grants = (grantRes.data ?? []) as Grant[];
  const features = ((featRes.data ?? []) as Feature[]).filter((f) => ["available", "pilot", "deprecated"].includes(f.state));
  const { tomorrow, farthest } = dateLimits();
  return (
    <>
      <PageHeader title="Extra access" intro="Give one customer facility a feature that is not on its plan, or extra item slots, until a date you choose. It switches itself off at the end date. Use it to keep a customer happy, or for a trial. Every grant needs a reason and a fresh authenticator code, and is recorded." />
      <Notice ok={sp.ok} error={sp.error} />
      <Card title="Give extra access">
        <form action={grantAccessAction} className="mt-2 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><label htmlFor="g-facility" className="label">Customer and facility</label>
            <select id="g-facility" name="facility" required className="field" defaultValue="">
              <option value="" disabled>Choose a facility</option>
              {options.map((o) => <option key={o.facility_id} value={o.facility_id}>{o.org_name}: {o.facility_name} ({o.plan_name})</option>)}
            </select></div>
          <div><label htmlFor="g-kind" className="label">What to give</label>
            <select id="g-kind" name="kind" className="field" defaultValue="feature"><option value="feature">A feature</option><option value="extra_assets">Extra items</option></select></div>
          <div><label htmlFor="g-feature" className="label">Feature (when giving a feature)</label>
            <select id="g-feature" name="feature" className="field" defaultValue="">
              <option value="">Choose a feature</option>
              {features.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
            </select></div>
          <div><label htmlFor="g-amount" className="label">How many extra items (when giving items)</label><input id="g-amount" name="amount" type="number" min={1} max={10000} className="field" /></div>
          <div><label htmlFor="g-until" className="label">Until (included)</label><input id="g-until" name="until" type="date" required min={tomorrow} max={farthest} className="field" /></div>
          <div className="sm:col-span-2"><label htmlFor="g-reason" className="label">Reason (5 to 300 characters)</label><input id="g-reason" name="reason" required minLength={5} maxLength={300} className="field" placeholder="Keeping this customer: one month of tasks free" /></div>
          <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">Give access</SubmitButton></div>
        </form>
      </Card>

      <h2 className="mt-8 text-lg font-semibold">Active grants</h2>
      {grants.length === 0 ? <EmptyState title="No extra access is active">Grants you give appear here until they end.</EmptyState> : (
        <ul className="mt-3 space-y-3">
          {grants.map((g) => (
            <li key={g.id}><Card as="div">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{g.org_name}: {g.facility_name} <Badge tone="info">{g.kind === "feature" ? g.feature_name ?? "Feature" : `${g.amount} extra items`}</Badge></p>
                  <p className="text-sm text-slate-700">Until {day(g.expires_at)}. Given {day(g.created_at)}. {g.reason}</p>
                </div>
                <form action={endGrantAction}><input type="hidden" name="grant" value={g.id} /><SubmitButton pendingText="Ending…" className="btn btn-secondary">End now</SubmitButton></form>
              </div>
            </Card></li>
          ))}
        </ul>
      )}
    </>
  );
}
