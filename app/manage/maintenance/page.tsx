import type { Metadata } from "next";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { UpgradeNotice } from "@/components/UpgradeNotice";
import { Alert, Badge, Card, EmptyState, PageHeader, type Tone } from "@/components/ui";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getJobsContext } from "@/lib/auth";
import { featureAccess } from "@/lib/features";
import { flagTitle } from "@/lib/inspection-flags";
import { DUE_LABEL, dueStatus, sortPlans, warrantyWindow, type DueStatus, type PlanRow } from "@/lib/maintenance";
import { formatInTimeZone } from "@/lib/time";
import { createPlanAction, recordInspectionAction, redactNoteAction, setPlanActiveAction, setPlanPhotoRequiredAction, setPlanTemplateAction, setPlanTypeAction, setWarrantyAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inspections" };

const TONE: Record<DueStatus, Tone> = { overdue: "danger", soon: "warning", ok: "success", paused: "neutral" };

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can } = await getJobsContext();
  if (!can("view") && !can("manage_jobs")) redirect("/manage/jobs");
  const canEdit = can("manage_assets") || can("manage_jobs");
  const { service_calibration: hasService } = await featureAccess(supabase, facility.id, ["service_calibration"]);
  const [plansRes, assetsRes, recordsRes, templatesRes, runsRes, flagsRes] = await Promise.all([
    supabase.from("maintenance_plans").select("id, asset_id, title, interval_days, checklist, block_collect, active, next_due_at, last_done_at, template_id, evidence_required, plan_type").eq("facility_id", facility.id),
    supabase.from("assets").select("id, name, category, status, warranty_expires_on").eq("facility_id", facility.id).neq("status", "retired").order("name").limit(500),
    supabase.from("maintenance_records").select("id, plan_id, asset_id, result, note, done_at").eq("facility_id", facility.id).order("done_at", { ascending: false }).limit(15),
    supabase.rpc("form_templates_list", { p_facility: facility.id }),
    supabase.rpc("inspection_runs_list", { p_facility: facility.id, p_limit: 15 }),
    supabase.rpc("inspection_flags_list", { p_facility: facility.id, p_include_resolved: false }),
  ]);
  const flags = (flagsRes.data ?? []) as { id: string; run_id: string; kind: string; detail: string; asset_name: string; plan_title: string; staff_name: string }[];
  const templates = ((templatesRes.data ?? []) as { id: string; name: string; kind: string; archived: boolean; published_version: number | null }[])
    .filter((t) => t.kind === "inspection" && !t.archived && t.published_version !== null);
  const runs = (runsRes.data ?? []) as { id: string; finished_at: string; duration_seconds: number; outcome: string; plan_title: string; asset_name: string; staff_name: string; photos: number; open_flags: number; verification: string | null }[];
  const assets = assetsRes.data ?? [];
  const nameOf = new Map(assets.map((a) => [a.id as string, String(a.name)]));
  const plans = sortPlans((plansRes.data ?? []) as PlanRow[]);
  const titleOf = new Map(plans.map((p) => [p.id, p.title]));
  const overdue = plans.filter((p) => dueStatus(p) === "overdue").length;
  const loadFailed = Boolean(plansRes.error || assetsRes.error);

  return (
    <>
      <PageHeader title="Inspections" intro={`Regular checks for equipment at ${facility.name}, such as a monthly battery test. Times are in ${facility.timezone}.`} />
      <Flash ok={sp.ok} error={sp.error} />
      {loadFailed && <Alert tone="danger" className="mb-4">The inspections could not be loaded. Please refresh.</Alert>}
      {overdue > 0 && <Alert tone="warning" className="mb-4"><strong>{overdue} {overdue === 1 ? "inspection is" : "inspections are"} overdue.</strong> Items set to block collection cannot be collected until the inspection is recorded.</Alert>}
      {!canEdit && <Alert tone="info" className="mb-4">Your role can see inspections but not add or record them.</Alert>}

      <div className="space-y-4">
        {plans.length === 0 ? (
          <EmptyState title="No inspections yet">Add one below. For example, “Battery check” every 30 days for a radio.</EmptyState>
        ) : plans.map((p) => {
          const status = dueStatus(p);
          return (
            <Card key={p.id} as="article">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">{p.title}</h2>
                  <p className="text-slate-700">{nameOf.get(p.asset_id) ?? "Item"}: every {p.interval_days} {p.interval_days === 1 ? "day" : "days"}{p.block_collect ? ", blocks collection when overdue" : ""}</p>
                </div>
                <Badge tone={TONE[status]}>{DUE_LABEL[status]}</Badge>
              </div>
              <p className="mt-2 text-sm text-slate-700">
                {p.active ? <>Next due {formatInTimeZone(p.next_due_at, facility.timezone)}. </> : null}
                {p.last_done_at ? <>Last checked {formatInTimeZone(p.last_done_at, facility.timezone)}.</> : <>Not checked yet.</>}
              </p>
              {canEdit && (
                <div className="mt-3 flex flex-wrap items-start gap-2">
                  {p.active && (
                    <details className="w-full rounded-lg border border-slate-300 p-3 sm:w-auto sm:min-w-[22rem]">
                      <summary className="cursor-pointer font-semibold">Record an inspection</summary>
                      <form action={recordInspectionAction} className="mt-3 space-y-3">
                        <input type="hidden" name="planId" value={p.id} />
                        <input type="hidden" name="count" value={p.checklist.length} />
                        {p.checklist.length > 0 && (
                          <fieldset className="space-y-1">
                            <legend className="label">Checklist (tick each one that is OK)</legend>
                            {p.checklist.map((item, i) => (
                              <label key={i} className="flex items-start gap-2"><input type="checkbox" name={`tick${i}`} className="mt-1.5 h-4 w-4" /> <span>{item}</span></label>
                            ))}
                          </fieldset>
                        )}
                        <fieldset className="flex gap-4">
                          <legend className="label">Result</legend>
                          <label className="flex items-center gap-2"><input type="radio" name="result" value="pass" defaultChecked className="h-4 w-4" /> Pass</label>
                          <label className="flex items-center gap-2"><input type="radio" name="result" value="fail" className="h-4 w-4" /> Fail (marks an available item faulty)</label>
                        </fieldset>
                        <div><label htmlFor={`note-${p.id}`} className="label">Note (optional, no resident details)</label>
                          <input id={`note-${p.id}`} name="note" maxLength={200} className="field" /></div>
                        <SubmitButton pendingText="Saving…">Save inspection</SubmitButton>
                      </form>
                    </details>
                  )}
                  {hasService && <form action={setPlanTypeAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="planId" value={p.id} />
                    <div><label htmlFor={`type-${p.id}`} className="label">Kind</label>
                      <select id={`type-${p.id}`} name="type" defaultValue={p.plan_type ?? "inspection"} className="field">
                        <option value="inspection">Inspection</option><option value="service">Service</option><option value="calibration">Calibration</option>
                      </select></div>
                    <SubmitButton pendingText="Saving…">Save</SubmitButton>
                  </form>}
                  <form action={setPlanActiveAction}>
                    <input type="hidden" name="planId" value={p.id} />
                    <input type="hidden" name="active" value={p.active ? "false" : "true"} />
                    <button className="btn btn-secondary">{p.active ? "Pause" : "Resume"}</button>
                  </form>
                  {templates.length > 0 && (
                    <form action={setPlanTemplateAction} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="planId" value={p.id} />
                      <div><label htmlFor={`tpl-${p.id}`} className="label">Staff form (template)</label>
                        <select id={`tpl-${p.id}`} name="templateId" defaultValue={p.template_id ?? ""} className="field">
                          <option value="">None: managers record it</option>
                          {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select></div>
                      <SubmitButton pendingText="Saving…">Save</SubmitButton>
                    </form>
                  )}
                  {p.template_id && (
                    <form action={setPlanPhotoRequiredAction}>
                      <input type="hidden" name="planId" value={p.id} />
                      <input type="hidden" name="required" value={p.evidence_required ? "false" : "true"} />
                      <button className="btn btn-secondary">{p.evidence_required ? "Photo required: make optional" : "Require a photo"}</button>
                    </form>
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {hasService ? (
      <Card title="Warranty dates" className="mt-6">
        {(() => {
          const withDate = ((assetsRes.data ?? []) as { id: string; name: string; warranty_expires_on: string | null }[]).filter((x) => x.warranty_expires_on).sort((x, y) => String(x.warranty_expires_on).localeCompare(String(y.warranty_expires_on)));
          const { today, soon } = warrantyWindow();
          return (
            <>
              {withDate.length === 0 ? <p className="text-slate-600">No warranty dates recorded yet.</p> : (
                <ul className="divide-y divide-slate-200">
                  {withDate.map((x) => (
                    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span><strong>{x.name}</strong>: ends {x.warranty_expires_on}</span>
                      {x.warranty_expires_on! < today ? <Badge tone="neutral">Expired</Badge> : x.warranty_expires_on! <= soon ? <Badge tone="warning">Ends within 90 days</Badge> : <Badge tone="success">In warranty</Badge>}
                    </li>
                  ))}
                </ul>
              )}
              {canEdit && (
                <form action={setWarrantyAction} className="mt-3 flex flex-wrap items-end gap-2">
                  <div><label htmlFor="w-asset" className="label">Item</label>
                    <select id="w-asset" name="assetId" required defaultValue="" className="field"><option value="" disabled>Choose an item</option>{assets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
                  <div><label htmlFor="w-date" className="label">Warranty ends (leave empty to clear)</label><input id="w-date" name="date" type="date" className="field" /></div>
                  <SubmitButton pendingText="Saving…">Save</SubmitButton>
                </form>
              )}
            </>
          );
        })()}
      </Card>
      ) : (
        <div className="mt-6"><UpgradeNotice featureKey="service_calibration" returnTo="/manage/maintenance" feature="Service, calibration and warranty" what="Set service and calibration plans, and warranty end dates, for your items." canUpgrade={can("manage_billing")} autoPrompt={false} /></div>
      )}

      {flags.length > 0 && (
        <Card title={`Needs a look (${flags.length})`} className="mt-6">
          <p className="mb-3 text-sm text-slate-700">Staff inspections that looked unusual. These are prompts only: nothing was blocked and no one was marked down.</p>
          <ul className="divide-y divide-slate-200">
            {flags.map((fl) => (
              <li key={fl.id} className="py-2 text-sm">
                <Link className="underline" href={`/manage/maintenance/runs/${fl.run_id}`}><strong>{fl.asset_name}</strong>: {fl.plan_title}</Link>{" "}
                · {fl.staff_name} · {flagTitle(fl.kind)}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {runs.length > 0 && (
        <Card title="Done by staff" className="mt-6">
          <p className="mb-3 text-sm text-slate-700">Inspections staff did from an item&apos;s QR label. Opening the label shows which item the inspection was started from. It does not prove the person was physically there, because a label can be photographed; use the review items and supervisor check for that.</p>
          <ul className="divide-y divide-slate-200">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span><Link className="underline" href={`/manage/maintenance/runs/${r.id}`}><strong>{r.asset_name}</strong></Link>: {r.plan_title} · {r.staff_name} · {formatInTimeZone(r.finished_at, facility.timezone)} · {r.duration_seconds < 60 ? `${r.duration_seconds}s` : `${Math.round(r.duration_seconds / 60)} min`}{r.photos > 0 ? ` · ${r.photos} ${r.photos === 1 ? "photo" : "photos"}` : ""}</span>
                <span className="flex flex-wrap items-center gap-2">
                  {r.open_flags > 0 && <Badge tone="warning">{r.open_flags} to review</Badge>}
                  {r.verification === "verified" && <Badge tone="info">Verified</Badge>}
                  {r.verification === "not_accepted" && <Badge tone="danger">Not accepted</Badge>}
                  <Badge tone={r.outcome === "pass" ? "success" : "danger"}>{r.outcome === "pass" ? "Passed" : "Failed"}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {canEdit && (
        <Card title="Add an inspection" className="mt-6">
          <form action={createPlanAction} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div><label htmlFor="assetId" className="label">Item</label>
                <select id="assetId" name="assetId" required className="field" defaultValue="">
                  <option value="" disabled>Choose an item</option>
                  {assets.map((a) => <option key={a.id as string} value={a.id as string}>{String(a.name)}{a.category ? ` (${String(a.category)})` : ""}</option>)}
                </select></div>
              <div><label htmlFor="title" className="label">Name of the check</label>
                <input id="title" name="title" required maxLength={80} placeholder="Battery check" className="field" /></div>
              <div><label htmlFor="days" className="label">Repeat every (days)</label>
                <input id="days" name="days" type="number" min={1} max={730} required defaultValue={30} className="field" /></div>
            </div>
            <div><label htmlFor="checklist" className="label">Checklist (optional, one item per line, up to 20)</label>
              <textarea id="checklist" name="checklist" rows={4} className="field" placeholder={"Battery holds charge\nScreen is clean and undamaged"} /></div>
            <label className="flex items-start gap-2"><input type="checkbox" name="block" className="mt-1.5 h-4 w-4" />
              <span><strong>Stop staff collecting this item when the check is overdue.</strong> They are told to see a manager. Returns and hand-overs always work.</span></label>
            <SubmitButton pendingText="Adding…">Add inspection</SubmitButton>
          </form>
        </Card>
      )}

      <Card title="Recent inspections" className="mt-6">
        {(recordsRes.data ?? []).length === 0 ? <p className="text-slate-700">Nothing recorded yet.</p> : (
          <div className="record-table-frame"><table role="table" className="record-table w-full text-left text-sm">
            <caption className="sr-only">Recent inspections</caption>
            <thead role="rowgroup" className="bg-slate-100"><tr role="row"><th role="columnheader" scope="col" className="p-2">When</th><th role="columnheader" scope="col" className="p-2">Item</th><th role="columnheader" scope="col" className="p-2">Check</th><th role="columnheader" scope="col" className="p-2">Result</th><th role="columnheader" scope="col" className="p-2">Note</th></tr></thead>
            <tbody role="rowgroup" className="divide-y divide-slate-200">
              {(recordsRes.data ?? []).map((r) => (
                <tr role="row" key={r.id as string}>
                  <td role="cell" className="p-2 whitespace-nowrap"><span className="record-label" aria-hidden="true">When</span>{formatInTimeZone(String(r.done_at), facility.timezone)}</td>
                  <td role="cell" className="p-2"><span className="record-label" aria-hidden="true">Item</span>{nameOf.get(r.asset_id as string) ?? "Item"}</td>
                  <td role="cell" className="p-2"><span className="record-label" aria-hidden="true">Check</span>{titleOf.get(r.plan_id as string) ?? "Inspection"}</td>
                  <td role="cell" className="p-2"><span className="record-label" aria-hidden="true">Result</span><Badge tone={r.result === "pass" ? "success" : "danger"}>{r.result === "pass" ? "Passed" : "Failed"}</Badge></td>
                  <td role="cell" className="p-2"><span className="record-label" aria-hidden="true">Note</span>{r.note ? String(r.note) : "–"}
                    {r.note && r.note !== "Note removed for privacy" ? (
                      <form action={redactNoteAction} className="mt-1"><input type="hidden" name="id" value={r.id as string} /><input type="hidden" name="kind" value="inspection" /><input type="hidden" name="return" value="/manage/maintenance" />
                        <button className="font-semibold text-red-800 underline">Remove note<span className="sr-only"> on {nameOf.get(r.asset_id as string) ?? "item"}</span></button></form>) : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
