import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { DeleteCustomer } from "@/components/platform/DeleteCustomer";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { platformCan, platformWhen, requirePlatform } from "@/lib/platform";
import { Notice } from "../../Notice";
import { addNoteAction, endOverrideAction, setOverrideAction } from "./actions";
import { deleteBlockedReason, deleteCustomerAction } from "./delete-action";

export const metadata: Metadata = { title: "Organisation", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

interface Detail {
  org_id: string; name: string; created_at: string; assets: number; staff: number; last_activity: string | null;
  billing: { plan_key: string; status: string; suspended: boolean; interval: string | null; period_end: string | null } | null;
  facilities: { id: string; name: string; plan: string }[];
  overrides: { id: string; feature_key: string; feature_name: string; mode: "allow" | "deny"; reason: string; created_at: string; expires_at: string | null }[];
  notes: { at: string; note: string; author: string | null }[];
}
interface Feature { key: string; name: string; state: string; core: boolean }

/** One customer on one screen: plan, facilities, overrides and support notes. Counts and plan state only, never staff or equipment names. */
export default async function OrganisationPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { org } = await params; const sp = await searchParams;
  if (!z.string().uuid().safeParse(org).success) notFound();
  const { supabase, me } = await requirePlatform("view_customers");
  const owner = platformCan(me, "owner");
  const [d, f] = await Promise.all([supabase.rpc("platform_org_detail", { p_org: org }), owner ? supabase.rpc("platform_features_overview") : Promise.resolve({ data: [], error: null })]);
  if (d.error) return <Alert tone="danger">Could not load this organisation. Please try again.</Alert>;
  if (!d.data) notFound();
  const o = d.data as unknown as Detail;
  const features = ((f.data ?? []) as Feature[]).filter((x) => !x.core);
  const blockedReason = owner ? await deleteBlockedReason(org) : undefined;
  return (
    <>
      <PageHeader title={o.name} intro="Counts and plan state only. Support notes are internal and permanent: never put resident or staff personal details in one." />
      <Notice ok={sp.ok} error={sp.error} />
      <div className="grid gap-3 sm:grid-cols-4">
        {[["Plan", o.billing ? `${o.billing.plan_key}${o.billing.suspended ? " (suspended)" : ""}` : "pilot"], ["Status", o.billing?.status ?? "none"], ["Equipment", String(o.assets)], ["Staff", String(o.staff)]].map(([k, v]) => (
          <div key={k} className="rounded-lg border border-slate-200 bg-white p-3"><p className="text-sm text-slate-600">{k}</p><p className="mt-1 text-xl font-semibold">{v}</p></div>
        ))}
      </div>
      <p className="mt-2 text-sm text-slate-700">Customer since {platformWhen(o.created_at)}. Last activity: {o.last_activity ? platformWhen(o.last_activity) : "none yet"}.</p>

      <Card title="Facilities"><ul className="mt-2 space-y-1">{o.facilities.map((x) => <li key={x.id}>{x.name} <Badge tone="info">{x.plan}</Badge></li>)}</ul></Card>

      <h2 className="mt-8 text-lg font-semibold">Feature overrides for this whole organisation</h2>
      <p className="text-sm text-slate-700">An override beats the plan for this organisation only. Allow gives a feature the plan does not include; block removes one the plan does include. Returns and history can never be blocked. Overrides cannot be edited, only ended, and every change is in the <a className="underline" href="/platform/audit">audit history</a>.</p>
      {o.overrides.length === 0 ? <EmptyState title="No overrides">This organisation gets exactly what its plan and any facility grants give it.</EmptyState> : (
        <ul className="mt-3 space-y-3">{o.overrides.map((x) => (
          <li key={x.id}><Card as="div"><div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="font-semibold">{x.feature_name} <Badge tone={x.mode === "allow" ? "success" : "danger"}>{x.mode === "allow" ? "Allowed" : "Blocked"}</Badge></p>
              <p className="text-sm text-slate-700">{x.expires_at ? `Until ${platformWhen(x.expires_at)}` : "No end date"}. Set {platformWhen(x.created_at)}. {x.reason}</p></div>
            {owner && <form action={endOverrideAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="org" value={org} /><input type="hidden" name="id" value={x.id} />
              <div><label htmlFor={`end-${x.id}`} className="label">Reason to end</label><input id={`end-${x.id}`} name="reason" required minLength={5} maxLength={300} className="field" /></div>
              <SubmitButton pendingText="Ending…" className="btn btn-secondary">End override</SubmitButton></form>}
          </div></Card></li>))}</ul>
      )}
      {owner && (
        <Card title="Add an override">
          <form action={setOverrideAction} className="mt-2 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="org" value={org} />
            <div><label htmlFor="o-feature" className="label">Feature</label>
              <select id="o-feature" name="feature" required className="field" defaultValue=""><option value="" disabled>Choose a feature</option>{features.map((x) => <option key={x.key} value={x.key}>{x.name} ({x.state.replace("_", " ")})</option>)}</select></div>
            <div><label htmlFor="o-mode" className="label">Allow or block</label><select id="o-mode" name="mode" className="field" defaultValue="allow"><option value="allow">Allow</option><option value="deny">Block</option></select></div>
            <div><label htmlFor="o-days" className="label">For how many days (blank = until you end it)</label><input id="o-days" name="days" type="number" min={1} max={730} className="field" /></div>
            <div><label htmlFor="o-reason" className="label">Reason (5 to 300 characters)</label><input id="o-reason" name="reason" required minLength={5} maxLength={300} className="field" /></div>
            <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">Save override</SubmitButton></div>
          </form>
        </Card>
      )}

      <h2 className="mt-8 text-lg font-semibold">Support notes</h2>
      <Card><form action={addNoteAction} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="org" value={org} />
        <div className="min-w-64 flex-1"><label htmlFor="n-note" className="label">New note (3 to 1000 characters)</label><textarea id="n-note" name="note" required minLength={3} maxLength={1000} rows={2} className="field" /></div>
        <SubmitButton pendingText="Saving…">Add note</SubmitButton></form></Card>
      {o.notes.length === 0 ? <EmptyState title="No notes yet" /> : (
        <ul className="mt-3 space-y-2">{o.notes.map((n, i) => <li key={i}><Card as="div"><p className="whitespace-pre-wrap">{n.note}</p><p className="mt-1 text-xs text-slate-600">{platformWhen(n.at)}{n.author ? ` · ${n.author}` : ""}</p></Card></li>)}</ul>
      )}
      {owner && <DeleteCustomer organisationName={o.name} deleteAction={deleteCustomerAction.bind(null, org)}
        blockedReason={blockedReason} />}
    </>
  );
}
