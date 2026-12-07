import type { SupabaseClient } from "@supabase/supabase-js";

export interface OperationsReport {
  timezone: string;
  inspections: { runs: number; passed: number; failed: number; avg_seconds: number; flagged_runs: number; verified: number; not_accepted: number; manager_records: number;
    by_plan: { title: string; plan_type: string; runs: number; passed: number; failed: number }[] };
  tasks: { total: number; done: number; done_late: number; missed: number; skipped: number; open: number;
    by_schedule: { title: string; total: number; done: number; done_late: number; missed: number; skipped: number }[] };
  quarantine: { placed: number; released: number; open_now: number; minor: number; major: number; safety: number; avg_hours_held: number };
  jobs: { opened: number; done: number; open_now: number };
}

export async function loadOperations(supabase: SupabaseClient, facilityId: string, range: { fromUtc: Date; toUtc: Date }) {
  const { data, error } = await supabase.rpc("operations_report", { p_facility_id: facilityId, p_from: range.fromUtc.toISOString(), p_to: range.toUtc.toISOString() });
  return { report: (data ?? null) as OperationsReport | null, error };
}

/** Share as a whole-number percentage; 0 when there is nothing to divide by. */
export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** "Section, Measure, Value" rows for the CSV download. Counts only: no names of people. */
export function operationsRows(r: OperationsReport): (string | number)[][] {
  const i = r.inspections; const t = r.tasks; const q = r.quarantine; const j = r.jobs;
  return [
    ["Inspections", "Staff inspections finished", i.runs], ["Inspections", "Passed", i.passed], ["Inspections", "Failed", i.failed],
    ["Inspections", "Average time (seconds)", i.avg_seconds], ["Inspections", "With review items", i.flagged_runs], ["Inspections", "Verified", i.verified],
    ["Inspections", "Not accepted", i.not_accepted], ["Inspections", "Recorded by managers", i.manager_records],
    ...i.by_plan.map((p): (string | number)[] => ["Inspections by plan", `${p.title} (${p.plan_type}): finished / passed / failed`, `${p.runs} / ${p.passed} / ${p.failed}`]),
    ["Tasks", "Due in period", t.total], ["Tasks", "Done", t.done], ["Tasks", "Done late", t.done_late], ["Tasks", "Missed", t.missed], ["Tasks", "Skipped", t.skipped],
    ["Tasks", "Still open", t.open], ["Tasks", "Done on time (%)", percent(t.done - t.done_late, t.total)],
    ...t.by_schedule.map((s): (string | number)[] => ["Tasks by schedule", `${s.title}: due / done / late / missed / skipped`, `${s.total} / ${s.done} / ${s.done_late} / ${s.missed} / ${s.skipped}`]),
    ["Quarantine", "Placed", q.placed], ["Quarantine", "Released", q.released], ["Quarantine", "In quarantine now", q.open_now], ["Quarantine", "Placed: minor", q.minor],
    ["Quarantine", "Placed: major", q.major], ["Quarantine", "Placed: safety", q.safety], ["Quarantine", "Average hours held (released in period)", q.avg_hours_held],
    ["Repair jobs", "Opened", j.opened], ["Repair jobs", "Done", j.done], ["Repair jobs", "Open now", j.open_now],
  ];
}
