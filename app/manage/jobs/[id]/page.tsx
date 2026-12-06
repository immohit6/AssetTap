import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Badge, Card, PageHeader, type Tone } from "@/components/ui";
import { getJobsContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";
import { uuidSchema } from "@/lib/validators";
import { assignJobAction, cancelJobAction, completeJobAction, receiveJobAction } from "../../job-actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Job" };

interface Detail {
  job: { id: string; kind: string; title: string; detail: string | null; priority: string; status: string; created_at: string; received_at: string | null; completed_at: string | null; completion_note: string | null; assigned: boolean; assigned_to_me: boolean };
  asset: { id: string; name: string; category: string; short_code: string; status: string };
  plan: { title: string; checklist: string[] } | null;
  events: { type: string; note: string | null; created_at: string; mine: boolean }[];
  history: { type: string; note: string | null; created_at: string }[];
}
const EVENT: Record<string, string> = { created: "Job raised", assigned: "Assigned", received: "Taken", completed: "Completed", cancelled: "Cancelled" };
const HISTORY: Record<string, string> = { fault_reported: "Fault reported", fault_resolved: "Fault resolved", inspection_passed: "Inspection passed", inspection_failed: "Inspection failed" };
const STATUS: Record<string, { label: string; tone: Tone }> = { open: { label: "Open", tone: "warning" }, received: { label: "In progress", tone: "info" }, done: { label: "Done", tone: "success" }, cancelled: { label: "Cancelled", tone: "neutral" } };

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!uuidSchema.safeParse(id).success) notFound();
  const { supabase, facility, can } = await getJobsContext();
  const { data, error } = await supabase.rpc("job_detail", { p_job_id: id });
  if (error || !data) notFound();
  const d = data as Detail;
  const j = d.job;
  const isOpen = j.status === "open" || j.status === "received";
  const canWork = can("work_jobs");
  const canManage = can("manage_jobs");
  // Opening the job counts as seeing its pop-up (for this person only).
  if (canWork || canManage) await supabase.rpc("dismiss_job_notice", { p_job: id });
  const people = canManage && isOpen
    ? (((await supabase.rpc("job_assignees", { p_facility_id: facility.id })).data ?? []) as { user_id: string; label: string }[])
    : [];
  const tz = facility.timezone;

  return (
    <>
      <p className="mb-2"><Link className="underline" href="/manage/jobs">← All jobs</Link></p>
      <PageHeader title={j.title} intro={<>{d.asset.name} <span className="font-mono text-sm">({d.asset.short_code})</span>{d.asset.category ? ` · ${d.asset.category}` : ""}</>}
        actions={<Badge tone={STATUS[j.status]?.tone}>{STATUS[j.status]?.label ?? j.status}</Badge>} />
      <Flash ok={sp.ok} error={sp.error} />
      {j.detail && <Card title="Details"><p>{j.detail}</p></Card>}

      {isOpen && canWork && (
        <Card title="Do this job" className="mt-4">
          {j.status === "open" && (
            <form action={receiveJobAction} className="mb-4">
              <input type="hidden" name="jobId" value={j.id} />
              <SubmitButton pendingText="Taking…">Take this job</SubmitButton>
              <p className="mt-1 text-sm text-slate-600">{j.assigned && !j.assigned_to_me ? "This job is assigned to someone else." : "Tell the team you are working on it."}</p>
            </form>
          )}
          <form action={completeJobAction} className="space-y-3">
            <input type="hidden" name="jobId" value={j.id} />
            {j.kind === "inspection" && d.plan && (
              <>
                <input type="hidden" name="count" value={d.plan.checklist.length} />
                {d.plan.checklist.length > 0 && (
                  <fieldset className="space-y-1">
                    <legend className="label">Checklist (tick each one that is OK)</legend>
                    {d.plan.checklist.map((item, i) => (
                      <label key={i} className="flex items-start gap-2"><input type="checkbox" name={`tick${i}`} className="mt-1.5 h-4 w-4" /> <span>{item}</span></label>
                    ))}
                  </fieldset>
                )}
                <fieldset className="flex gap-4">
                  <legend className="label">Result</legend>
                  <label className="flex items-center gap-2"><input type="radio" name="result" value="pass" defaultChecked className="h-4 w-4" /> Pass</label>
                  <label className="flex items-center gap-2"><input type="radio" name="result" value="fail" className="h-4 w-4" /> Fail (a repair job is raised)</label>
                </fieldset>
              </>
            )}
            <div><label htmlFor="note" className="label">{j.kind === "repair" ? "What was done (optional, no resident details)" : "Note (optional, no resident details)"}</label>
              <input id="note" name="note" maxLength={200} className="field" /></div>
            <SubmitButton pendingText="Saving…">{j.kind === "repair" ? "Mark as repaired" : "Complete job"}</SubmitButton>
            {j.kind === "repair" && <p className="text-sm text-slate-600">This puts the item back in use.</p>}
          </form>
        </Card>
      )}

      {isOpen && canManage && (
        <Card title="Manage this job" className="mt-4">
          <form action={assignJobAction} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="jobId" value={j.id} />
            <div><label htmlFor="assignee" className="label">Assign to</label>
              <select id="assignee" name="assignee" required className="field" defaultValue=""><option value="" disabled>Choose a person</option>
                {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.label}</option>)}</select></div>
            <SubmitButton className="btn btn-secondary" pendingText="Assigning…">Assign</SubmitButton>
          </form>
          <details className="mt-4 rounded-lg border border-slate-300 p-3">
            <summary className="cursor-pointer font-medium">Cancel this job</summary>
            <form action={cancelJobAction} className="mt-3 space-y-2">
              <input type="hidden" name="jobId" value={j.id} />
              <label htmlFor="cancel-note" className="label">Reason (optional)</label>
              <input id="cancel-note" name="note" maxLength={200} className="field" />
              <SubmitButton className="btn btn-danger" pendingText="Cancelling…">Cancel job</SubmitButton>
            </form>
          </details>
        </Card>
      )}

      <Card title="This job" className="mt-4">
        <ol className="divide-y divide-slate-200">
          {d.events.map((e, i) => (
            <li key={i} className="py-2"><span className="font-medium">{EVENT[e.type] ?? e.type}</span>{e.mine ? " (you)" : ""} · {formatInTimeZone(e.created_at, tz)}{e.note ? <span className="block text-slate-700">{e.note}</span> : null}</li>
          ))}
        </ol>
      </Card>

      <Card title="Repair and inspection history of this item" className="mt-4">
        {d.history.length === 0 ? <p className="text-slate-700">Nothing recorded yet.</p> : (
          <ul className="divide-y divide-slate-200">
            {d.history.map((h, i) => (
              <li key={i} className="py-2"><span className="font-medium">{HISTORY[h.type] ?? h.type}</span> · {formatInTimeZone(h.created_at, tz)}{h.note ? <span className="block text-slate-700">{h.note}</span> : null}</li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
