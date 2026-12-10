import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { UpgradeNotice } from "@/components/UpgradeNotice";
import { Alert, Badge, Card, EmptyState, PageHeader, type Tone } from "@/components/ui";
import { getJobsContext } from "@/lib/auth";
import { featureAccess } from "@/lib/features";
import { formatInTimeZone } from "@/lib/time";
import { placeHoldAction, releaseHoldAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quarantine" };

const TONE: Record<string, Tone> = { minor: "warning", major: "danger", safety: "danger" };
const RULE: Record<string, string> = {
  minor: "Needs a note saying why it is fine to use again.",
  major: "Needs a finished repair job or a passing inspection since it was quarantined, and a note.",
  safety: "Needs a finished repair job or a passing inspection, a note, and a second manager (the person who quarantined it cannot approve, unless they are an owner or administrator).",
};
type Hold = { id: string; asset_id: string; severity: string; reason: string; placed_at: string; status: string; released_at: string | null; release_note: string | null; release_evidence: string | null };

export default async function QuarantinePage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can } = await getJobsContext();
  if (!can("view") && !can("manage_jobs")) redirect("/manage/jobs");
  const canEdit = can("manage_assets");
  const { quarantine: hasQuarantine } = await featureAccess(supabase, facility.id, ["quarantine"]);
  const [holdsRes, assetsRes] = await Promise.all([
    supabase.from("asset_holds").select("id, asset_id, severity, reason, placed_at, status, released_at, release_note, release_evidence").eq("facility_id", facility.id).order("placed_at", { ascending: false }).limit(60),
    supabase.from("assets").select("id, name, status").eq("facility_id", facility.id).neq("status", "retired").order("name").limit(500),
  ]);
  const holds = (holdsRes.data ?? []) as Hold[];
  const assets = (assetsRes.data ?? []) as { id: string; name: string; status: string }[];
  const nameOf = new Map(assets.map((a) => [a.id, a.name]));
  const open = holds.filter((h) => h.status === "open" && nameOf.has(h.asset_id));
  const heldIds = new Set(open.map((h) => h.asset_id));
  const past = holds.filter((h) => h.status === "released").slice(0, 15);
  const tz = facility.timezone;
  return (
    <>
      <PageHeader title="Quarantine" intro={`Take an item out of use until it is safe, for ${facility.name}. A quarantined item cannot be collected. Returns still work. Only an approval puts it back: marking a fault resolved or finishing a repair does not.`} />
      {sp.ok && !sp.ok.startsWith("upgrade_") && <Alert tone="success">{sp.ok}</Alert>}
      {sp.error && !sp.error.startsWith("upgrade_") && <Alert tone="danger">{sp.error}</Alert>}
      {(holdsRes.error || assetsRes.error) && <Alert tone="danger">The quarantine list could not be loaded. Please refresh.</Alert>}

      {canEdit && !hasQuarantine && <UpgradeNotice featureKey="quarantine" returnTo="/manage/quarantine" flash={sp} feature="Quarantine" what="Quarantine locks an item out of use until a manager approves its return. Items already in quarantine can still be approved back into service." canUpgrade={can("manage_billing")} autoPrompt={open.length === 0 && !holdsRes.error && !assetsRes.error} />}
      {canEdit && hasQuarantine && (
        <Card>
          <h2 className="text-lg font-semibold">Quarantine an item</h2>
          <form action={placeHoldAction} className="mt-3 grid gap-3 sm:grid-cols-2">
            <div><label htmlFor="q-asset" className="label">Item</label>
              <select id="q-asset" name="assetId" required className="field" defaultValue="">
                <option value="" disabled>Choose an item</option>
                {assets.filter((a) => !heldIds.has(a.id)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select></div>
            <div><label htmlFor="q-sev" className="label">How serious</label>
              <select id="q-sev" name="severity" className="field" defaultValue="minor">
                <option value="minor">Minor: cosmetic or small issue</option>
                <option value="major">Major: does not work properly</option>
                <option value="safety">Safety: could hurt someone</option>
              </select></div>
            <div className="sm:col-span-2"><label htmlFor="q-reason" className="label">Why</label><input id="q-reason" name="reason" required minLength={3} maxLength={200} className="field" placeholder="Battery swelling" /></div>
            <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">Quarantine</SubmitButton></div>
          </form>
        </Card>
      )}

      <h2 className="mt-8 text-lg font-semibold">In quarantine now</h2>
      {open.length === 0 ? <EmptyState title="Nothing is in quarantine">Items you quarantine appear here until someone approves their return.</EmptyState> : (
        <div className="mt-3 space-y-3">
          {open.map((h) => (
            <Card key={h.id}>
              <p className="font-semibold">{nameOf.get(h.asset_id)} <Badge tone={TONE[h.severity] ?? "neutral"}>{h.severity}</Badge></p>
              <p className="text-sm text-slate-700">{h.reason}</p>
              <p className="text-sm text-slate-600">Since {formatInTimeZone(h.placed_at, tz)}. {RULE[h.severity]}</p>
              {canEdit && (
                <form action={releaseHoldAction} className="mt-3 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="holdId" value={h.id} />
                  <div className="grow"><label htmlFor={`rel-${h.id}`} className="label">Approve return to service: why is it safe?</label>
                    <input id={`rel-${h.id}`} name="note" required minLength={10} maxLength={200} className="field w-full" placeholder="Battery replaced and tested" /></div>
                  <SubmitButton pendingText="Saving…">Approve return</SubmitButton>
                </form>
              )}
            </Card>
          ))}
        </div>
      )}

      {past.length > 0 && (
        <>
          <h2 className="mt-8 text-lg font-semibold">Recently returned to service</h2>
          <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {past.map((h) => (
              <li key={h.id} className="p-3"><p className="font-medium">{nameOf.get(h.asset_id) ?? "Item"} <Badge tone="neutral">{h.severity}</Badge></p>
                <p className="text-sm text-slate-600">{h.reason}. Approved {h.released_at ? formatInTimeZone(h.released_at, tz) : ""} ({(h.release_evidence ?? "").replace("_", " ")}): {h.release_note}</p></li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
