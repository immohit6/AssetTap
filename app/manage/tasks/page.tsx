import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { UpgradeNotice } from "@/components/UpgradeNotice";
import { Alert, Badge, Card, EmptyState, PageHeader, type Tone } from "@/components/ui";
import { getJobsContext } from "@/lib/auth";
import { featureAccess } from "@/lib/features";
import { formatInTimeZone } from "@/lib/time";
import { createTaskScheduleAction, setTaskAlertsAction, setTaskScheduleActiveAction, skipTaskOccurrenceAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Recurring tasks" };

const DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]] as const;
const HISTORY_LIMIT = 200;
/** Start of the period shown (a plain number of days back; the page is rendered fresh for every request). */
function periodStart(days: number) { return new Date(Date.now() - days * 86_400_000).toISOString(); }
const TONE: Record<string, Tone> = { open: "info", done: "success", skipped: "neutral", missed: "danger" };
const LABEL: Record<string, string> = { open: "Open", done: "Done", skipped: "Skipped", missed: "Missed" };

type Schedule = { id: string; title: string; mode: string; shift_name: string | null; start_time: string | null; due_time: string | null; days_of_week: number[]; active: boolean; template_id: string | null; remind_minutes: number | null; alert_missed: boolean };
type Completion = { occurrence_id: string; staff_id: string; late: boolean; completed_at: string; answered: boolean };
type Occurrence = { id: string; schedule_id: string; starts_at: string; due_at: string; status: string };

function when(s: Schedule) {
  const days = s.days_of_week.length === 7 ? "every day" : s.days_of_week.map((d) => DAYS[d - 1]![1]).join(", ");
  return s.mode === "shift" ? `Every ${s.shift_name} shift, ${days}` : `${(s.start_time ?? "").slice(0, 5)} to ${(s.due_time ?? "").slice(0, 5)}, ${days}`;
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; status?: string; schedule?: string; days?: string }> }) {
  const sp = await searchParams;
  const fStatus = (["open", "done", "missed", "skipped"] as const).find((x) => x === sp.status) ?? "";
  const fDays = ["7", "30", "90"].includes(sp.days ?? "") ? Number(sp.days) : 30;
  const fSchedule = /^[0-9a-f-]{36}$/.test(sp.schedule ?? "") ? sp.schedule! : "";
  const since = periodStart(fDays);
  const { supabase, facility, can } = await getJobsContext();
  if (!can("view") && !can("manage_jobs")) redirect("/manage/jobs");
  const canEdit = can("manage_assets") || can("manage_jobs");
  const { recurring_tasks: hasTasks } = await featureAccess(supabase, facility.id, ["recurring_tasks"]);
  if (!hasTasks) return (<><PageHeader title="Recurring tasks" /><UpgradeNotice featureKey="recurring_tasks" returnTo="/manage/tasks" flash={sp} feature="Recurring tasks" what="Recurring tasks are cleaning and checking jobs that repeat on a schedule, done on the shared tablet or from a QR label." canUpgrade={can("manage_billing")} /></>);
  const [schedRes, occRes, shiftRes, tplRes, compRes, staffRes] = await Promise.all([
    supabase.from("task_schedules").select("id, title, mode, shift_name, start_time, due_time, days_of_week, active, template_id, remind_minutes, alert_missed").eq("facility_id", facility.id).order("title").limit(100),
    (() => {
      let q = supabase.from("task_occurrences").select("id, schedule_id, starts_at, due_at, status").eq("facility_id", facility.id).gte("due_at", since).order("due_at", { ascending: false }).limit(HISTORY_LIMIT);
      if (fStatus) q = q.eq("status", fStatus);
      if (fSchedule) q = q.eq("schedule_id", fSchedule);
      return q;
    })(),
    supabase.from("shifts").select("name").eq("facility_id", facility.id).order("starts_at"),
    supabase.rpc("form_templates_list", { p_facility: facility.id }),
    supabase.from("task_completions").select("occurrence_id, staff_id, late, completed_at, template_version_id").eq("facility_id", facility.id).gte("completed_at", since).order("completed_at", { ascending: false }).limit(HISTORY_LIMIT),
    supabase.from("staff").select("id, display_name").eq("facility_id", facility.id).limit(1000),
  ]);
  const doneBy = new Map(((compRes.data ?? []) as (Omit<Completion, "answered"> & { template_version_id: string | null })[]).map((c) => [c.occurrence_id, { ...c, answered: c.template_version_id !== null }]));
  const names = new Map(((staffRes.data ?? []) as { id: string; display_name: string }[]).map((x) => [x.id, x.display_name]));
  const schedules = (schedRes.data ?? []) as Schedule[];
  const occurrences = (occRes.data ?? []) as Occurrence[];
  const shifts = ((shiftRes.data ?? []) as { name: string }[]).map((s) => s.name);
  const templates = ((tplRes.data ?? []) as { id: string; name: string; kind: string; published_version?: unknown; status?: string }[]).filter((t) => t.kind === "task");
  const counts = { done: 0, missed: 0, skipped: 0, open: 0, late: 0 };
  for (const o of occurrences) {
    if (o.status === "done" || o.status === "missed" || o.status === "skipped" || o.status === "open") counts[o.status] += 1;
    if (o.status === "done" && doneBy.get(o.id)?.late) counts.late += 1;
  }
  const titleOf = new Map(schedules.map((s) => [s.id, s.title]));
  const tz = facility.timezone;
  return (
    <>
      <PageHeader title="Recurring tasks" intro={`Jobs that repeat, such as cleaning or checking, for ${facility.name}. Each one is created automatically on its schedule, using shift times and your facility's time zone. Staff do them from the shared tablet or an item's QR label. Alerts go to managers by e-mail, only for tasks where you switch them on.`} />
      {sp.ok && <Alert tone="success">{sp.ok}</Alert>}
      {sp.error && <Alert tone="danger">{sp.error}</Alert>}
      {(schedRes.error || occRes.error) && <Alert tone="danger">The tasks could not be loaded. Please refresh.</Alert>}

      {canEdit && (
        <Card>
          <h2 className="text-lg font-semibold">Add a recurring task</h2>
          <form action={createTaskScheduleAction} className="mt-3 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="facilityId" value={facility.id} />
            <div className="sm:col-span-2"><label htmlFor="task-title" className="label">Task name (required)</label>
              <input id="task-title" name="title" required minLength={3} maxLength={80} className="field" placeholder="Wipe down handsets" /></div>
            <div><label htmlFor="task-mode" className="label">Repeats</label>
              <select id="task-mode" name="mode" className="field" defaultValue="time">
                <option value="time">At set times</option>
                {shifts.length > 0 && <option value="shift">Every shift</option>}
              </select></div>
            {shifts.length > 0 && (
              <div><label htmlFor="task-shift" className="label">Shift (for “Every shift”)</label>
                <select id="task-shift" name="shiftName" className="field" defaultValue={shifts[0]}>{shifts.map((s) => <option key={s}>{s}</option>)}</select></div>
            )}
            <div><label htmlFor="task-start" className="label">Starts (for “At set times”)</label><input id="task-start" name="start" type="time" defaultValue="06:00" className="field" /></div>
            <div><label htmlFor="task-due" className="label">Due by</label><input id="task-due" name="due" type="time" defaultValue="07:00" className="field" /></div>
            <fieldset className="sm:col-span-2 flex flex-wrap gap-3">
              <legend className="label">Days</legend>
              {DAYS.map(([n, name]) => <label key={n} className="flex items-center gap-1"><input type="checkbox" name="day" value={n} defaultChecked className="h-4 w-4" /> {name}</label>)}
            </fieldset>
            {templates.length > 0 && (
              <div className="sm:col-span-2"><label htmlFor="task-template" className="label">Form to fill in (optional)</label>
                <select id="task-template" name="templateId" className="field" defaultValue=""><option value="">None</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            )}
            <div className="sm:col-span-2"><SubmitButton pendingText="Adding…">Add task</SubmitButton></div>
          </form>
          {templates.length === 0 && <p className="mt-2 text-sm text-slate-600">To attach a form, first publish a template of type “task” under Forms and templates.</p>}
        </Card>
      )}

      <h2 className="mt-8 text-lg font-semibold">Schedules</h2>
      {schedules.length === 0 ? <EmptyState title="No recurring tasks yet">Add one above and the tasks will be created for you.</EmptyState> : (
        <div className="mt-3 space-y-3">
          {schedules.map((s) => (
            <Card key={s.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><p className="font-semibold">{s.title} {!s.active && <Badge tone="neutral">Paused</Badge>}</p><p className="text-sm text-slate-600">{when(s)}</p></div>
                {canEdit && (
                  <form action={setTaskScheduleActiveAction}>
                    <input type="hidden" name="id" value={s.id} /><input type="hidden" name="active" value={s.active ? "false" : "true"} />
                    <button className="btn btn-secondary">{s.active ? "Pause" : "Resume"}</button>
                  </form>
                )}
              </div>
              {canEdit && (
                <form action={setTaskAlertsAction} className="mt-3 flex flex-wrap items-end gap-3 border-t border-slate-200 pt-3">
                  <input type="hidden" name="id" value={s.id} />
                  <div><label htmlFor={`remind-${s.id}`} className="label">Heads-up if not started, minutes before due</label>
                    <input id={`remind-${s.id}`} name="remind" type="number" min={5} max={480} defaultValue={s.remind_minutes ?? ""} placeholder="Off" className="field w-28" /></div>
                  <label className="flex items-center gap-2"><input type="checkbox" name="missed" defaultChecked={s.alert_missed} className="h-4 w-4" /> E-mail me when it is missed</label>
                  <SubmitButton pendingText="Saving…">Save alerts</SubmitButton>
                </form>
              )}
            </Card>
          ))}
        </div>
      )}

      <h2 className="mt-8 text-lg font-semibold">Task history</h2>
      <form method="get" className="mt-3 flex flex-wrap items-end gap-3" aria-label="Filter the task history">
        <div><label htmlFor="f-days" className="label">Period</label>
          <select id="f-days" name="days" className="field" defaultValue={String(fDays)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></div>
        <div><label htmlFor="f-status" className="label">Status</label>
          <select id="f-status" name="status" className="field" defaultValue={fStatus}><option value="">All</option><option value="open">Open</option><option value="done">Done</option><option value="missed">Missed</option><option value="skipped">Skipped</option></select></div>
        <div><label htmlFor="f-schedule" className="label">Task</label>
          <select id="f-schedule" name="schedule" className="field" defaultValue={fSchedule}><option value="">All tasks</option>{schedules.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select></div>
        <button type="submit" className="btn btn-secondary">Show</button>
        {(fStatus || fSchedule || fDays !== 30) && <a href="/manage/tasks" className="text-sm underline">Clear filters</a>}
      </form>
      <p className="mt-3 text-sm text-slate-700" aria-live="polite">
        {occurrences.length} {occurrences.length === 1 ? "task" : "tasks"} shown
        {counts.done + counts.missed + counts.skipped + counts.open > 0 && <>: {counts.done} done ({counts.late} late), {counts.missed} missed, {counts.skipped} skipped, {counts.open} open</>}.
        {occurrences.length >= HISTORY_LIMIT && " Showing the latest 200; narrow the period or pick one task to see the rest."}
      </p>
      {occurrences.length === 0 ? <p className="mt-2 text-slate-600">{fStatus || fSchedule ? "No tasks match these filters." : "No tasks in this period yet. Tasks appear up to 12 hours before they start."}</p> : (
        <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {occurrences.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div><p className="font-medium">{titleOf.get(o.schedule_id) ?? "Task"}</p>
                <p className="text-sm text-slate-600">{formatInTimeZone(o.starts_at, tz)} to {formatInTimeZone(o.due_at, tz)}</p>
                {doneBy.get(o.id) && <p className="text-sm text-slate-600">Done by {names.get(doneBy.get(o.id)!.staff_id) ?? "a staff member"} at {formatInTimeZone(doneBy.get(o.id)!.completed_at, tz)}{doneBy.get(o.id)!.late ? " (late)" : ""}{doneBy.get(o.id)!.answered ? ", form completed" : ""}</p>}</div>
              <div className="flex items-center gap-3">
                <Badge tone={TONE[o.status] ?? "neutral"}>{LABEL[o.status] ?? o.status}</Badge>
                {canEdit && o.status === "open" && (
                  <details><summary className="cursor-pointer text-sm underline">Skip</summary>
                    <form action={skipTaskOccurrenceAction} className="mt-2 flex items-end gap-2">
                      <input type="hidden" name="id" value={o.id} />
                      <div><label htmlFor={`skip-${o.id}`} className="label">Why?</label><input id={`skip-${o.id}`} name="reason" required minLength={3} maxLength={200} className="field" /></div>
                      <SubmitButton pendingText="Saving…">Skip</SubmitButton>
                    </form>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
