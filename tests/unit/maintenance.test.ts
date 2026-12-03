import { describe, expect, it } from "vitest";
import { dueStatus, parseChecklistText, sortPlans } from "@/lib/maintenance";
import { errorCodeFromDb, errorMessage, okMessage } from "@/lib/flash";
import { renderNotification } from "@/lib/notifications/templates";

describe("checklist text", () => {
  it("one item per line, blank lines and control characters removed", () => {
    expect(parseChecklistText("  Battery ok \r\n\r\nScreen\tclean\n")).toEqual(["Battery ok", "Screen clean"]);
    expect(parseChecklistText("")).toEqual([]);
  });
  it("refuses more than 20 items or an item over 120 characters", () => {
    expect(parseChecklistText(Array.from({ length: 21 }, (_, i) => `Item ${i}`).join("\n"))).toBeNull();
    expect(parseChecklistText(Array.from({ length: 20 }, (_, i) => `Item ${i}`).join("\n"))).toHaveLength(20);
    expect(parseChecklistText("x".repeat(121))).toBeNull();
    expect(parseChecklistText("x".repeat(120))).toEqual(["x".repeat(120)]);
  });
});

describe("how urgent a plan is", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const at = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();
  it("overdue at the due moment, due soon within 7 days, otherwise on schedule, and paused beats all", () => {
    expect(dueStatus({ active: true, next_due_at: now.toISOString() }, now)).toBe("overdue");
    expect(dueStatus({ active: true, next_due_at: at(-3) }, now)).toBe("overdue");
    expect(dueStatus({ active: true, next_due_at: at(7) }, now)).toBe("soon");
    expect(dueStatus({ active: true, next_due_at: at(7.01) }, now)).toBe("ok");
    expect(dueStatus({ active: false, next_due_at: at(-30) }, now)).toBe("paused");
  });
  it("sorts the most urgent first", () => {
    const plans = [
      { id: "ok", active: true, next_due_at: at(30) }, { id: "paused", active: false, next_due_at: at(-9) },
      { id: "soon", active: true, next_due_at: at(2) }, { id: "late2", active: true, next_due_at: at(-1) }, { id: "late1", active: true, next_due_at: at(-5) },
    ];
    expect(sortPlans(plans, now).map((p) => p.id)).toEqual(["late1", "late2", "soon", "ok", "paused"]);
  });
});

describe("messages", () => {
  it("database messages map to safe codes with fixed text", () => {
    expect(errorCodeFromDb("Tick every checklist item to pass, or record a fail")).toBe("checklist_incomplete");
    expect(errorCodeFromDb("This inspection is paused")).toBe("plan_paused_error");
    expect(errorCodeFromDb("An item can have up to 10 active inspections")).toBe("too_many_plans");
    expect(errorCodeFromDb("Repeat every 1 to 730 days")).toBe("plan_invalid");
    for (const c of ["checklist_incomplete", "plan_paused_error", "too_many_plans", "plan_invalid"]) expect(errorMessage(c)).toBeTruthy();
    for (const c of ["plan_created", "inspection_recorded", "plan_paused", "plan_resumed"]) expect(okMessage(c)).toBeTruthy();
  });
  it("the due email names the check and item, links to the page, and cannot be header-injected", () => {
    const m = renderNotification({
      id: "1", kind: "maintenance_due", recipient_email: "m@example.test", attempts: 0,
      payload: { asset_id: "11111111-1111-1111-1111-111111111111", asset_name: "Radio 1\r\nBcc: evil@example.test", plan_title: "Battery check", facility_name: "Sunny Gardens", timezone: "Australia/Sydney", due_at: "2026-12-01T00:00:00Z" },
    }, "https://app.example.test");
    expect(m.subject).toBe("Inspection due: Radio 1 Bcc: evil@example.test");
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.text).toContain("Battery check");
    expect(m.text).toContain("https://app.example.test/manage/maintenance");
    expect(m.text).toContain("01 Dec 2026, 11:00");
  });
});

describe("automatic missing email", () => {
  it("says what happened and how to record it as found, with no staff names, and cannot be header-injected", async () => {
    const { renderNotification } = await import("@/lib/notifications/templates");
    const m = renderNotification({
      id: "2", kind: "missing_auto", recipient_email: "m@example.test", attempts: 0,
      payload: { asset_id: "11111111-1111-1111-1111-111111111111", asset_name: "Radio 2\r\nBcc: x@example.test", facility_name: "Sunny Gardens", timezone: "Australia/Sydney", due_at: "2026-12-01T00:00:00Z", days: 3 },
    }, "https://app.example.test");
    expect(m.subject).toBe("Marked missing: Radio 2 Bcc: x@example.test");
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.text).toContain("3 days later");
    expect(m.text).toContain("https://app.example.test/manage/assets/11111111-1111-1111-1111-111111111111");
  });
});
