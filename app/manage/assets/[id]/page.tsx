import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EditAssetForm } from "@/components/ManageForms";
import { Flash } from "@/components/Flash";
import { StatusBadge } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";
import { uuidSchema } from "@/lib/validators";
import { TYPE_LABEL, whoLabel } from "@/lib/history";
import { extendDueAction, manageAssetAction, managerTransferAction, markMissingAction, moveAssetAction, recoverAssetAction } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit equipment" };

export default async function AssetDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!uuidSchema.safeParse(id).success) notFound();
  const { supabase, facility, facilities, can } = await getManagerContext();
  const canManage = can("manage_assets");
  const [{ data: asset }, { data: events }, { data: staffList }] = await Promise.all([
    supabase.from("asset_board").select("id, name, category, short_code, status, display_status, holder_name, due_at").eq("id", id).eq("facility_id", facility.id).maybeSingle(),
    supabase.from("event_log").select("id, type, note, staff_name, related_staff_name, by_manager, created_at").eq("asset_id", id).eq("facility_id", facility.id).order("created_at", { ascending: false }).limit(15),
    canManage ? supabase.from("staff").select("id, display_name").eq("facility_id", facility.id).eq("active", true).order("display_name") : Promise.resolve({ data: [] as { id: string; display_name: string }[] }),
  ]);
  if (!asset) notFound();
  const back = `/manage/assets/${id}`;
  const hidden = (action: string) => (<><input type="hidden" name="assetId" value={id} /><input type="hidden" name="action" value={action} /><input type="hidden" name="returnTo" value={back} /></>);

  return (
    <>
      <p className="mb-2"><Link className="underline" href="/manage/assets">← All equipment</Link></p>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{asset.name}</h1><StatusBadge status={asset.display_status} />
        <span className="font-mono text-slate-600">{asset.short_code}</span>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          {canManage && <EditAssetForm id={id} name={asset.name} category={asset.category} />}
          <div className="card space-y-3">
            <h2 className="text-lg font-semibold">Label and status</h2>
            <Link className="btn btn-secondary" href={`/manage/labels?id=${id}`}>Print QR label</Link>
            {canManage && asset.status === "faulty" && <form action={manageAssetAction}>{hidden("resolve_fault")}<SubmitButton>Mark fault as resolved</SubmitButton></form>}
            {canManage && asset.status === "checked_out" && <form action={manageAssetAction}>{hidden("force_return")}<p className="mb-2 text-sm text-slate-700">Held by {asset.holder_name}. Use this if they left without returning it.</p><SubmitButton className="btn btn-secondary">Mark as returned</SubmitButton></form>}
            {canManage && asset.status === "checked_out" && (
              <details className="rounded-lg border border-slate-300 p-3">
                <summary className="cursor-pointer font-medium">Give more time{asset.due_at ? ` (due ${formatInTimeZone(String(asset.due_at), facility.timezone)})` : ""}</summary>
                <form action={extendDueAction} className="mt-3 space-y-2">
                  <input type="hidden" name="assetId" value={id} /><input type="hidden" name="returnTo" value={back} />
                  <p className="text-sm text-slate-700">For an extension or a double shift. Counted from the current due time (or from now if it is already late). Recorded in the audit log.</p>
                  <label className="label" htmlFor="ext-hours">Extra time</label>
                  <select id="ext-hours" name="hours" className="field" defaultValue="8">
                    {[1, 2, 4, 8, 12, 24].map((h) => <option key={h} value={h}>{h} hour{h === 1 ? "" : "s"}</option>)}
                  </select>
                  <label className="label" htmlFor="ext-reason">Reason</label>
                  <input id="ext-reason" name="reason" required minLength={3} maxLength={200} className="field" placeholder="e.g. working a double shift" />
                  <SubmitButton className="btn btn-secondary">Extend</SubmitButton>
                </form>
              </details>
            )}
            {canManage && asset.status === "checked_out" && (
              <details className="rounded-lg border border-slate-300 p-3">
                <summary className="cursor-pointer font-medium">Move to someone else</summary>
                <form action={managerTransferAction} className="mt-3 space-y-2">
                  <input type="hidden" name="assetId" value={id} /><input type="hidden" name="returnTo" value={back} />
                  <p className="text-sm text-slate-700">Use this when the holder has gone and someone else is now using the item. It moves straight away and is recorded as a manager action. (Staff can also hand items over themselves.)</p>
                  <label className="label" htmlFor="mv-staff">Give it to</label>
                  <select id="mv-staff" name="staffId" required className="field" defaultValue="">
                    <option value="" disabled>Choose a person</option>
                    {(staffList ?? []).map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
                  </select>
                  <label className="label" htmlFor="mv-note">Note (optional)</label>
                  <input id="mv-note" name="note" maxLength={200} className="field" />
                  <SubmitButton pendingText="Moving…">Move it</SubmitButton>
                </form>
              </details>
            )}
            {canManage && asset.status !== "retired" && asset.status !== "missing" && (
              <details className="rounded-lg border border-slate-300 p-3">
                <summary className="cursor-pointer font-medium">Mark as missing</summary>
                <form action={markMissingAction} className="mt-3 space-y-2">
                  <input type="hidden" name="assetId" value={id} /><input type="hidden" name="returnTo" value={back} />
                  <p className="text-sm text-slate-700">Use this when the item can&apos;t be found. If someone held it, their holding ends now and the history keeps who last had it. Staff can&apos;t collect it until you record that it was found.</p>
                  <label className="label" htmlFor="miss-note">What happened? (optional)</label>
                  <input id="miss-note" name="note" maxLength={200} className="field" />
                  <SubmitButton className="btn btn-danger" pendingText="Saving…">Mark as missing</SubmitButton>
                </form>
              </details>
            )}
            {canManage && asset.status === "missing" && (
              <form action={recoverAssetAction} className="space-y-2 rounded-lg border-2 border-emerald-600 p-3">
                <input type="hidden" name="assetId" value={id} /><input type="hidden" name="returnTo" value={back} />
                <h3 className="font-semibold">This item is missing. Found it?</h3>
                <fieldset className="space-y-1"><legend className="label">Condition when found</legend>
                  <label className="flex items-center gap-2"><input type="radio" name="condition" value="ok" required className="h-4 w-4" /> Checked and fine: put it back in service</label>
                  <label className="flex items-center gap-2"><input type="radio" name="condition" value="damaged" className="h-4 w-4" /> Damaged: mark it faulty</label>
                </fieldset>
                <label className="label" htmlFor="rec-note">Where was it? (optional)</label>
                <input id="rec-note" name="note" maxLength={200} className="field" />
                <SubmitButton pendingText="Saving…">Record as found</SubmitButton>
              </form>
            )}
            {canManage && asset.status !== "retired" && (
              <details className="rounded-lg border border-slate-300 p-3">
                <summary className="cursor-pointer font-medium">Create a new QR token</summary>
                <form action={manageAssetAction} className="mt-3 space-y-2">{hidden("rotate_qr")}
                  <p className="text-sm text-slate-700">Use this if a label was lost or copied. <strong>The old label stops working immediately</strong>, so you will need to print and stick on a new one.</p>
                  <SubmitButton className="btn btn-danger" pendingText="Rotating…">Rotate QR token</SubmitButton>
                </form>
              </details>
            )}
            {canManage && asset.status === "available" && facilities.length > 1 && (
              <details className="rounded-lg border border-slate-300 p-3">
                <summary className="cursor-pointer font-medium">Move to another facility</summary>
                <form action={moveAssetAction} className="mt-3 space-y-2">
                  <input type="hidden" name="assetId" value={asset.id} />
                  <p className="text-sm text-slate-700">This item is retired here (its history stays here) and a <strong>new item with a new QR label</strong> is created at the facility you choose. The old label stops working. You need manager rights at both facilities.</p>
                  <label htmlFor="toFacility" className="label">Move to</label>
                  <select id="toFacility" name="toFacility" required className="field" defaultValue="">
                    <option value="" disabled>Choose a facility</option>
                    {facilities.filter((f) => f.id !== facility.id).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select>
                  <SubmitButton className="btn btn-danger" pendingText="Moving…">Move item</SubmitButton>
                </form>
              </details>
            )}
            {canManage && asset.status !== "retired" && (
              <details className="rounded-lg border border-slate-300 p-3">
                <summary className="cursor-pointer font-medium">Retire this item</summary>
                <form action={manageAssetAction} className="mt-3 space-y-2">{hidden("retire")}
                  <p className="text-sm text-slate-700">Retired items can&apos;t be collected and disappear from the tablet. History is kept. This cannot be undone.</p>
                  <SubmitButton className="btn btn-danger" pendingText="Retiring…">Retire item</SubmitButton>
                </form>
              </details>
            )}
          </div>
        </div>

        <section aria-labelledby="hist" className="card">
          <h2 id="hist" className="mb-3 text-lg font-semibold">Recent history</h2>
          {events?.length ? (
            <ul className="divide-y divide-slate-200">
              {events.map((e) => (
                <li key={e.id} className="py-2">
                  <span className="font-medium">{TYPE_LABEL[e.type] ?? e.type}</span>{" "}
                  <span className="text-slate-700">{e.staff_name ? `by ${whoLabel(e)}` : e.by_manager ? "by a manager" : ""}</span>
                  {e.note && <span className="block text-sm text-slate-600">“{e.note}”</span>}
                  <span className="block text-sm text-slate-500">{formatInTimeZone(e.created_at, facility.timezone)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-slate-600">No history yet.</p>}
          <p className="mt-3"><Link className="underline" href={`/manage/history?asset=${id}`}>Full history</Link></p>
        </section>
      </div>
    </>
  );
}
