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

export interface FacilityOperations { facility_id: string; name: string; report: OperationsReport }

/** Organisation-wide totals: one report per facility, each with that facility's own days. Owners and administrators only (the database decides). */
export async function loadOrgOperations(supabase: SupabaseClient, orgId: string, from: string, to: string) {
  const { data, error } = await supabase.rpc("org_operations_totals", { p_org: orgId, p_from: from, p_to: to });
  return { rows: (data ?? []) as FacilityOperations[], error };
}

/** Sum of every facility's report, for the headline numbers. */
export function sumOperations(rows: FacilityOperations[]) {
  const n = (pick: (r: OperationsReport) => number) => rows.reduce((t, x) => t + Number(pick(x.report) ?? 0), 0);
  return {
    insp_runs: n((r) => r.inspections.runs), insp_passed: n((r) => r.inspections.passed), insp_failed: n((r) => r.inspections.failed),
    tasks_total: n((r) => r.tasks.total), tasks_done: n((r) => r.tasks.done), tasks_late: n((r) => r.tasks.done_late), tasks_missed: n((r) => r.tasks.missed),
    q_placed: n((r) => r.quarantine.placed), q_open: n((r) => r.quarantine.open_now),
    jobs_opened: n((r) => r.jobs.opened), jobs_done: n((r) => r.jobs.done), jobs_open: n((r) => r.jobs.open_now),
  };
}

/** One CSV row per facility, then a total row. Counts only. */
export const ORG_HEADERS = ["Facility", "Inspections finished", "Passed", "Failed", "Tasks due", "Tasks done on time (%)", "Tasks missed", "Quarantine placed", "In quarantine now", "Repair jobs opened", "Repair jobs done", "Repair jobs open now"];
export function orgRows(rows: FacilityOperations[]): (string | number)[][] {
  const line = (name: string, r: OperationsReport): (string | number)[] => [name, r.inspections.runs, r.inspections.passed, r.inspections.failed, r.tasks.total, percent(r.tasks.done - r.tasks.done_late, r.tasks.total), r.tasks.missed, r.quarantine.placed, r.quarantine.open_now, r.jobs.opened, r.jobs.done, r.jobs.open_now];
  const t = sumOperations(rows);
  return [...rows.map((x) => line(x.name, x.report)),
    ["All facilities", t.insp_runs, t.insp_passed, t.insp_failed, t.tasks_total, percent(t.tasks_done - t.tasks_late, t.tasks_total), t.tasks_missed, t.q_placed, t.q_open, t.jobs_opened, t.jobs_done, t.jobs_open]];
}
