import { describe, expect, it } from "vitest";
import { operationsRows, percent, type OperationsReport } from "@/lib/operations-report";

const r: OperationsReport = {
  timezone: "Australia/Sydney",
  inspections: { runs: 3, passed: 2, failed: 1, avg_seconds: 70, flagged_runs: 1, verified: 1, not_accepted: 1, manager_records: 2, by_plan: [{ title: "Phone service", plan_type: "service", runs: 3, passed: 2, failed: 1 }] },
  tasks: { total: 5, done: 2, done_late: 1, missed: 1, skipped: 1, open: 1, by_schedule: [{ title: "Wipe handsets", total: 5, done: 2, done_late: 1, missed: 1, skipped: 1 }] },
  quarantine: { placed: 3, released: 1, open_now: 2, minor: 1, major: 1, safety: 1, avg_hours_held: 10 },
  jobs: { opened: 2, done: 1, open_now: 1 },
};
describe("operations report helpers", () => {
  it("percent rounds and never divides by zero", () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(2, 3)).toBe(67);
    expect(percent(0, 0)).toBe(0);
  });
  it("makes a flat CSV of counts, with on-time share and per-plan lines", () => {
    const rows = operationsRows(r);
    expect(rows.find((x) => x[1] === "Done on time (%)")![2]).toBe(20);
    expect(rows).toContainEqual(["Inspections by plan", "Phone service (service): finished / passed / failed", "3 / 2 / 1"]);
    expect(rows.every((x) => x.length === 3)).toBe(true);
  });
});

import { orgRows, sumOperations } from "@/lib/operations-report";
describe("organisation totals helpers", () => {
  it("adds facilities up and ends the CSV with a total row", () => {
    const rows = [{ facility_id: "1", name: "North", report: r }, { facility_id: "2", name: "South", report: r }];
    expect(sumOperations(rows).insp_runs).toBe(6);
    const csv = orgRows(rows);
    expect(csv).toHaveLength(3);
    expect(csv[2]![0]).toBe("All facilities");
    expect(csv[2]![1]).toBe(6);
  });
});
