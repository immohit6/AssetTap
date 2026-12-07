import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";
import { planItemsAction } from "@/app/manage/billing/actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Active items on your plan" };

type Item = { id: string; name: string; short_code: string; paused: boolean; paused_at: string | null; out: boolean; holder: string | null; due_at: string | null };
const PROBLEMS: Record<string, string> = {
  too_many: "You chose more items than your plan allows at this facility.",
  unlimited: "This facility's plan has no item limit, so nothing is paused.",
  failed: "That could not be saved. Please try again.",
  forbidden: "You don't have access to that.",
};

export default async function PlanItemsPage({ searchParams }: { searchParams: Promise<{ problem?: string; saved?: string }> }) {
  const { supabase, can, facility } = await getManagerContext();
  if (!can("view")) redirect("/manage");
  const sp = await searchParams;
  const { data, error } = await supabase.rpc("paused_assets", { p_facility: facility.id });
  if (error || !data) return <Alert tone="danger">This page couldn&apos;t be loaded. Please refresh.</Alert>;
  const r = data as { limit: number | null; active: number; assets: Item[] };
  const pausedOut = r.assets.filter((a) => a.paused && a.out);
  const paused = r.assets.filter((a) => a.paused);
  const editable = can("manage_assets") && r.limit !== null;

  return (
    <>
      <PageHeader title="Active items on your plan" intro={`${facility.name}: ${r.active} active of ${r.limit ?? "unlimited"} allowed. Paused items keep their history and labels.`} />
      {sp.problem && PROBLEMS[sp.problem] && <Alert tone="warning" className="mb-4">{PROBLEMS[sp.problem]}</Alert>}
      {sp.saved && <Alert tone="success" className="mb-4">Saved. The items you chose are active; the rest are paused.</Alert>}

      {pausedOut.length > 0 && (
        <Card title="Paused but still out: please get these back" className="mb-4 border-2 border-amber-500">
          <p className="mb-2 text-slate-700">Staff can always return these with the label or on the tablet. Once returned they stay paused until you switch them back on or upgrade.</p>
          <ul className="divide-y divide-slate-200">
            {pausedOut.map((a) => (
              <li key={a.id} className="py-2">
                <Link className="font-medium underline" href={`/manage/assets/${a.id}`}>{a.name}</Link> <span className="text-sm text-slate-600">{a.short_code}</span>
                <span className="block text-sm">With {a.holder ?? "someone"}{a.due_at ? `, due ${formatInTimeZone(a.due_at, facility.timezone)}` : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {paused.length === 0 && <p className="card mb-4">No items are paused at this facility.</p>}

      {editable ? (
        <form action={planItemsAction}>
          <Card title={`Choose which items are active (up to ${r.limit})`}>
            <fieldset>
              <legend className="sr-only">Active items</legend>
              <ul className="grid gap-1 sm:grid-cols-2">
                {r.assets.map((a) => (
                  <li key={a.id}>
                    <label className="flex min-h-11 items-center gap-2">
                      <input type="checkbox" name="keep" value={a.id} defaultChecked={!a.paused} className="h-5 w-5" />
                      <span>{a.name} <span className="text-sm text-slate-600">{a.short_code}</span>{a.paused ? <> <Badge tone="neutral">Paused</Badge></> : null}{a.out ? <> <Badge tone="warning">Out</Badge></> : null}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
            <div className="mt-3"><SubmitButton>Save active items</SubmitButton></div>
          </Card>
        </form>
      ) : paused.length > 0 && (
        <Card title="Paused items">
          <ul className="list-disc pl-5">{paused.map((a) => <li key={a.id}>{a.name} ({a.short_code})</li>)}</ul>
        </Card>
      )}
      {can("manage_billing") && <p className="mt-4">Need more? <Link className="underline" href="/manage/billing/change">Upgrade your plan</Link>; paused items switch back on with the same labels.</p>}
    </>
  );
}
