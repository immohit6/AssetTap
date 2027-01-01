import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getJobsContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";
import { uuidSchema } from "@/lib/validators";
import { flagTitle } from "@/lib/inspection-flags";
import { keepPhotoAction, resolveFlagAction, verifyRunAction } from "../../../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inspection record", robots: { index: false, follow: false } };

interface Run { id: string; finished_at: string; started_at: string; duration_seconds: number; outcome: string; qr_verified: boolean; plan_title: string; asset_name: string; staff_name: string; note: string | null }
interface Flag { id: string; kind: string; detail: string; resolved_at: string | null; resolution_note: string | null }
interface Review { flags: Flag[]; verification: { decision: string; note: string | null; at: string } | null }
interface Photo { id: string; taken_at: string; keep: boolean; retention_until: string }

/** One staff inspection and its photos. Photos are shown through this site only (never a storage link) and are deleted 12 months after they were taken unless kept. */
export default async function RunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const id = uuidSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const sp = await searchParams;
  const { supabase, facility, can } = await getJobsContext();
  const canEdit = can("manage_assets") || can("manage_jobs");
  const [runsRes, photosRes, reviewRes] = await Promise.all([
    supabase.rpc("inspection_runs_list", { p_facility: facility.id, p_limit: 200 }),
    supabase.rpc("inspection_run_evidence", { p_run: id.data }),
    supabase.rpc("inspection_run_review", { p_run: id.data }),
  ]);
  const review = (reviewRes.data ?? { flags: [], verification: null }) as Review;
  const run = ((runsRes.data ?? []) as Run[]).find((r) => r.id === id.data);
  if (!run) notFound();
  const photos = (photosRes.data ?? []) as Photo[];
  return (
    <>
      <PageHeader title={`${run.asset_name}: ${run.plan_title}`} intro={`Done by ${run.staff_name} on ${formatInTimeZone(run.finished_at, facility.timezone)}. Times are in ${facility.timezone}.`} />
      <Flash ok={sp.ok} error={sp.error} />
      <p className="mb-4"><Link className="underline" href="/manage/maintenance">Back to inspections</Link></p>
      <Card title="Record">
        <p className="text-sm">
          <Badge tone={run.outcome === "pass" ? "success" : "danger"}>{run.outcome === "pass" ? "Passed" : "Failed"}</Badge>{" "}
          {run.qr_verified ? <Badge tone="info">Opened from the item&apos;s label</Badge> : null}{" "}
          Took {run.duration_seconds < 60 ? `${run.duration_seconds} seconds` : `${Math.round(run.duration_seconds / 60)} minutes`}.
        </p>
        {run.note && <p className="mt-2 text-sm">Note: {run.note}</p>}
      </Card>
      {review.flags.length > 0 && (
        <Card title="Review items" className="mt-6">
          <p className="mb-3 text-sm text-slate-700">Asset Tap noticed something unusual. This is only a prompt to take a look: nothing was blocked and no one was marked down.</p>
          <ul className="grid gap-4">
            {review.flags.map((fl) => (
              <li key={fl.id} className="grid gap-2 border-b border-slate-100 pb-4">
                <p className="text-sm"><strong>{flagTitle(fl.kind)}.</strong> {fl.detail}{" "}
                  {fl.resolved_at ? <Badge tone="success">Resolved</Badge> : <Badge tone="warning">Open</Badge>}</p>
                {fl.resolved_at ? (
                  <p className="text-sm text-slate-700">Note: {fl.resolution_note}</p>
                ) : canEdit ? (
                  <form action={resolveFlagAction} className="grid max-w-xl gap-2">
                    <input type="hidden" name="flagId" value={fl.id} />
                    <input type="hidden" name="runId" value={run.id} />
                    <label className="label" htmlFor={`fl-${fl.id}`}>What did you find? (5 to 300 characters)</label>
                    <input id={`fl-${fl.id}`} name="note" required minLength={5} maxLength={300} className="field" />
                    <SubmitButton pendingText="Saving…">Resolve</SubmitButton>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Supervisor check" className="mt-6">
        {review.verification ? (
          <p className="text-sm">
            {review.verification.decision === "verified" ? <Badge tone="success">Verified</Badge> : <Badge tone="danger">Not accepted</Badge>}{" "}
            {formatInTimeZone(review.verification.at, facility.timezone)}{review.verification.note ? `: ${review.verification.note}` : ""}
          </p>
        ) : canEdit ? (
          <form action={verifyRunAction} className="grid max-w-xl gap-3">
            <input type="hidden" name="runId" value={run.id} />
            <fieldset className="flex flex-wrap gap-4">
              <legend className="label">Is this inspection acceptable?</legend>
              <label className="flex items-center gap-2"><input type="radio" name="decision" value="verified" defaultChecked /> Verified</label>
              <label className="flex items-center gap-2"><input type="radio" name="decision" value="not_accepted" /> Not accepted</label>
            </fieldset>
            <div><label className="label" htmlFor="verify-note">Note (needed if not accepted)</label><input id="verify-note" name="note" maxLength={300} className="field" /></div>
            <SubmitButton pendingText="Saving…">Save</SubmitButton>
            <p className="text-sm text-slate-700">This only records your decision. It does not change the item or the inspection; raise a job if something needs fixing.</p>
          </form>
        ) : <p className="text-sm text-slate-700">Not reviewed yet.</p>}
      </Card>
      <Card title={`Photos (${photos.length})`} className="mt-6">
        {photosRes.error && <Alert tone="danger">The photos could not be loaded. Please refresh.</Alert>}
        {!photosRes.error && photos.length === 0 && <p className="text-sm text-slate-700">No photos were added, or they have been deleted after 12 months.</p>}
        <div className="grid gap-6 sm:grid-cols-2">
          {photos.map((p) => (
            <figure key={p.id} className="grid gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- served through this site with a permission check, so next/image optimisation does not apply */}
              <img src={`/manage/maintenance/photo/${p.id}`} alt={`Evidence photo taken ${formatInTimeZone(p.taken_at, facility.timezone)}`} className="w-full rounded border border-slate-300" loading="lazy" />
              <figcaption className="text-sm text-slate-700">
                Taken {formatInTimeZone(p.taken_at, facility.timezone)}.{" "}
                {p.keep ? "Kept: it will not be deleted." : `Deleted on ${formatInTimeZone(p.retention_until, facility.timezone)} unless kept.`}
              </figcaption>
              {canEdit && (
                <form action={keepPhotoAction}>
                  <input type="hidden" name="photoId" value={p.id} />
                  <input type="hidden" name="runId" value={run.id} />
                  <input type="hidden" name="keep" value={p.keep ? "false" : "true"} />
                  <SubmitButton pendingText="Saving…">{p.keep ? "Stop keeping this photo" : "Keep this photo"}</SubmitButton>
                </form>
              )}
            </figure>
          ))}
        </div>
      </Card>
    </>
  );
}
