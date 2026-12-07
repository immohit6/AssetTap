import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Badge, Card, EmptyState, PageHeader, type Tone } from "@/components/ui";
import { getJobsContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";
import { createJobAction } from "../job-actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Jobs" };

interface JobRow {
  id: string; kind: string; title: string; detail: string | null; priority: string; status: string;
  created_at: string; completed_at: string | null; completion_note: string | null;
  asset_name: string; short_code: string; assigned: boolean; assigned_to_me: boolean; assigned_label: string | null;
}
interface Assignee { user_id: string; label: string; role: string }

const PRIORITY: Record<string, { label: string; tone: Tone }> = { urgent: { label: "Urgent", tone: "danger" }, normal: { label: "Normal", tone: "neutral" }, low: { label: "Low", tone: "info" } };
const STATUS: Record<string, { label: string; tone: Tone }> = { open: { label: "Open", tone: "warning" }, received: { label: "In progress", tone: "info" }, done: { label: "Done", tone: "success" }, cancelled: { label: "Cancelled", tone: "neutral" } };
const KIND: Record<string, string> = { repair: "Repair", inspection: "Inspection", other: "Job" };

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ scope?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can } = await getJobsContext();
  if (!can("view") && !can("work_jobs") && !can("manage_jobs")) notFound();
  const scope = sp.scope === "done" ? "done" : "active";
  const canManage = can("manage_jobs");
  const [listRes, assetsRes, peopleRes] = await Promise.all([
    supabase.rpc("list_jobs", { p_facility_id: facility.id, p_scope: scope }),
    canManage ? supabase.from("assets").select("id, name, short_code").eq("facility_id", facility.id).neq("status", "retired").order("name").limit(500) : Promise.resolve({ data: [] }),
    canManage ? supabase.rpc("job_assignees", { p_facility_id: facility.id }) : Promise.resolve({ data: [] }),
  ]);
  const jobs = (Array.isArray(listRes.data) ? listRes.data : []) as JobRow[];
  const assets = (assetsRes.data ?? []) as { id: string; name: string; short_code: string }[];
  const people = (Array.isArray(peopleRes.data) ? peopleRes.data : []) as Assignee[];

  return (
    <>
      <PageHeader title="Jobs" intro="Repairs and inspections for the equipment at this facility. A reported fault or a due inspection creates a job automatically." />
      <Flash ok={sp.ok} error={sp.error} />
      <nav aria-label="Job lists" className="mb-4 flex gap-2">
        <Link href="/manage/jobs" aria-current={scope === "active" ? "page" : undefined} className={`btn min-h-10 ${scope === "active" ? "btn-primary" : "btn-secondary"}`}>Open jobs</Link>
        <Link href="/manage/jobs?scope=done" aria-current={scope === "done" ? "page" : undefined} className={`btn min-h-10 ${scope === "done" ? "btn-primary" : "btn-secondary"}`}>Finished</Link>
      </nav>

      {jobs.length === 0 ? (
        <EmptyState title={scope === "active" ? "No open jobs" : "Nothing finished yet"}>
          {scope === "active" ? "When someone reports a fault or an inspection is due, a job appears here." : "Completed and cancelled jobs show here."}
        </EmptyState>
      ) : (
        <ul className="space-y-3" aria-label={scope === "active" ? "Open jobs" : "Finished jobs"}>
          {jobs.map((j) => (
            <li key={j.id}>
              <Card as="article" className={j.status === "open" ? "border-2 border-amber-500 bg-amber-50" : undefined}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold"><Link className="underline" href={`/manage/jobs/${j.id}`}>{j.title}</Link></h2>
                    <p className="text-slate-700">{KIND[j.kind] ?? "Job"} · {j.asset_name} <span className="font-mono text-sm">({j.short_code})</span></p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {j.status === "open" && <Badge tone="danger">Needs action</Badge>}
                    <Badge tone={STATUS[j.status]?.tone}>{STATUS[j.status]?.label ?? j.status}</Badge>
                    {j.status !== "done" && j.status !== "cancelled" && <Badge tone={PRIORITY[j.priority]?.tone}>{PRIORITY[j.priority]?.label ?? j.priority}</Badge>}
                  </div>
                </div>
                {j.detail && <p className="mt-2">{j.detail}</p>}
                <p className="mt-2 text-sm text-slate-600">
                  {scope === "active"
                    ? <>Raised {formatInTimeZone(j.created_at, facility.timezone)}. {j.assigned_to_me ? "Assigned to you." : j.assigned ? (j.assigned_label ? `Assigned to ${j.assigned_label}.` : "Assigned to someone.") : "Not assigned yet."}</>
                    : <>Finished {j.completed_at ? formatInTimeZone(j.completed_at, facility.timezone) : ""}.{j.completion_note ? ` ${j.completion_note}` : ""}</>}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <details className="card mt-6">
          <summary className="cursor-pointer text-lg font-semibold">Create a job</summary>
          {assets.length === 0 ? <p className="mt-3 text-slate-700">Add an item first.</p> : (
            <form action={createJobAction} className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><label htmlFor="assetId" className="label">Item</label>
                <select id="assetId" name="assetId" required className="field" defaultValue="">
                  <option value="" disabled>Choose an item</option>
                  {assets.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.short_code})</option>)}
                </select></div>
              <div><label htmlFor="kind" className="label">Type</label>
                <select id="kind" name="kind" className="field" defaultValue="repair"><option value="repair">Repair</option><option value="other">Other job</option></select></div>
              <div className="sm:col-span-2"><label htmlFor="title" className="label">What needs doing (up to 80 characters)</label>
                <input id="title" name="title" required maxLength={80} className="field" /></div>
              <div className="sm:col-span-2"><label htmlFor="detail" className="label">Details (optional, no resident details)</label>
                <input id="detail" name="detail" maxLength={200} className="field" /></div>
              <div><label htmlFor="priority" className="label">Priority</label>
                <select id="priority" name="priority" className="field" defaultValue="normal"><option value="urgent">Urgent</option><option value="normal">Normal</option><option value="low">Low</option></select></div>
              <div><label htmlFor="assignee" className="label">Assign to (optional)</label>
                <select id="assignee" name="assignee" className="field" defaultValue=""><option value="">Anyone can take it</option>
                  {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.label}</option>)}</select></div>
              <div className="sm:col-span-2"><SubmitButton pendingText="Creating…">Create job</SubmitButton></div>
            </form>
          )}
        </details>
      )}
    </>
  );
}
