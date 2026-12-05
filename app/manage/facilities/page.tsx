import type { Metadata } from "next";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { archiveFacilityAction, createFacilityAction, switchFacilityAction, updateFacilityAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Facilities" };

const AU_ZONES = ["Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Adelaide", "Australia/Perth", "Australia/Hobart", "Australia/Darwin", "Australia/Canberra"];

export default async function FacilitiesPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { facility, facilities, can } = await getManagerContext();
  const canEdit = can("manage_facilities");
  const zones = Array.from(new Set([...AU_ZONES, ...facilities.map((f) => f.timezone), "Pacific/Auckland", "UTC"]));
  return (
    <>
      <PageHeader title="Facilities" intro="Each facility has its own equipment, staff, tablets, shifts and rules. People who work at more than one keep a single Employee ID and PIN (add them from the Staff page)." />
      <Flash ok={sp.ok} error={sp.error} />
      {!canEdit && <Alert tone="info" className="mb-4">Only owners and administrators can add or change facilities. You can switch between the facilities you have been given.</Alert>}
      <div className="space-y-4">
        {facilities.map((f) => (
          <Card key={f.id} as="article">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">{f.name}</h2>
                <p className="text-slate-700">Time zone: {f.timezone}</p>
              </div>
              {f.id === facility.id ? <Badge tone="info">Working here now</Badge> : (
                <form action={switchFacilityAction}><input type="hidden" name="facilityId" value={f.id} /><input type="hidden" name="returnTo" value="/manage" /><button className="btn btn-secondary min-h-10">Switch to this facility</button></form>
              )}
            </div>
            {canEdit && (
              <details className="mt-3 rounded-lg border border-slate-300 p-3">
                <summary className="cursor-pointer font-semibold">Change name or time zone</summary>
                <form action={updateFacilityAction} className="mt-3 grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end">
                  <input type="hidden" name="facilityId" value={f.id} />
                  <div><label htmlFor={`name-${f.id}`} className="label">Name</label><input id={`name-${f.id}`} name="name" required maxLength={120} defaultValue={f.name} className="field" /></div>
                  <div><label htmlFor={`tz-${f.id}`} className="label">Time zone</label>
                    <select id={`tz-${f.id}`} name="timezone" defaultValue={f.timezone} className="field">{zones.map((z) => <option key={z} value={z}>{z}</option>)}</select></div>
                  <SubmitButton pendingText="Saving…">Save</SubmitButton>
                </form>
                <p className="mt-2 text-sm text-slate-600">A new time zone applies to new collections; equipment already out keeps its due time.</p>
              </details>
            )}
            {canEdit && facilities.length > 1 && (
              <details className="mt-3 rounded-lg border border-red-300 p-3">
                <summary className="cursor-pointer font-semibold text-red-900">Archive this facility</summary>
                <form action={archiveFacilityAction} className="mt-3 space-y-2">
                  <input type="hidden" name="facilityId" value={f.id} />
                  <p className="text-sm text-slate-700">Retires every item here, switches off its tablets, deactivates its staff <strong>at this facility</strong> and pauses its inspections. History is kept. It can&apos;t be done while anything is checked out, and <strong>it can&apos;t be undone</strong>.</p>
                  <label htmlFor={`confirm-${f.id}`} className="label">Type <strong>{f.name}</strong> to confirm</label>
                  <input id={`confirm-${f.id}`} name="confirmName" required maxLength={120} autoComplete="off" className="field" />
                  <SubmitButton className="btn btn-danger" pendingText="Archiving…">Archive facility</SubmitButton>
                </form>
              </details>
            )}
          </Card>
        ))}
      </div>
      {canEdit && (
        <Card title="Add a facility" className="mt-6">
          <form action={createFacilityAction} className="grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end">
            <div><label htmlFor="new-name" className="label">Name</label><input id="new-name" name="name" required maxLength={120} placeholder="Sunny Gardens, East Wing" className="field" /></div>
            <div><label htmlFor="new-tz" className="label">Time zone</label>
              <select id="new-tz" name="timezone" defaultValue="Australia/Sydney" className="field">{zones.map((z) => <option key={z} value={z}>{z}</option>)}</select></div>
            <SubmitButton pendingText="Adding…">Add facility</SubmitButton>
          </form>
        </Card>
      )}
    </>
  );
}
