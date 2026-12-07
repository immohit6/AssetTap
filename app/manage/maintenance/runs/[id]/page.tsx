import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { getJobsContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";
import { uuidSchema } from "@/lib/validators";
import { keepPhotoAction } from "../../../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inspection record", robots: { index: false, follow: false } };

interface Run { id: string; finished_at: string; started_at: string; duration_seconds: number; outcome: string; qr_verified: boolean; plan_title: string; asset_name: string; staff_name: string; note: string | null }
interface Photo { id: string; taken_at: string; keep: boolean; retention_until: string }

/** One staff inspection and its photos. Photos are shown through this site only (never a storage link) and are deleted 12 months after they were taken unless kept. */
export default async function RunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const id = uuidSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const sp = await searchParams;
  const { supabase, facility, can } = await getJobsContext();
  const canEdit = can("manage_assets") || can("manage_jobs");
  const [runsRes, photosRes] = await Promise.all([
    supabase.rpc("inspection_runs_list", { p_facility: facility.id, p_limit: 200 }),
    supabase.rpc("inspection_run_evidence", { p_run: id.data }),
  ]);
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
          {run.qr_verified ? <Badge tone="info">Scanned at the item</Badge> : null}{" "}
          Took {run.duration_seconds < 60 ? `${run.duration_seconds} seconds` : `${Math.round(run.duration_seconds / 60)} minutes`}.
        </p>
        {run.note && <p className="mt-2 text-sm">Note: {run.note}</p>}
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
