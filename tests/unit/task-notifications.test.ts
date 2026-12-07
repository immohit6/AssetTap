import { describe, expect, it } from "vitest";
import { renderNotification, type NotificationKind } from "@/lib/notifications/templates";

const n = (kind: NotificationKind, payload: Record<string, unknown>) => renderNotification({ id: "1", kind, recipient_email: "m@example.test", payload, attempts: 0 }, "https://app.example");
const base = { task_title: "Wipe handsets", facility_name: "Rose Court", timezone: "Australia/Sydney", due_at: "2027-04-06T20:00:00Z", minutes_overdue: 45 };

describe("recurring task e-mails", () => {
  it("heads-up, missed and escalation say what, where and when, with a link to the tasks page", () => {
    const r = n("task_reminder", base);
    expect(r.subject).toBe("Task due soon, not started: Wipe handsets");
    expect(r.text).toContain("Rose Court");
    expect(r.text).toContain("https://app.example/manage/tasks");
    expect(n("task_missed", base).subject).toBe("Task missed: Wipe handsets");
    expect(n("task_missed", base).text).toContain("45 minutes ago");
    expect(n("task_escalation", { ...base, minutes_overdue: 150 }).text).toContain("2 hours");
  });
  it("control characters in a task name cannot split the subject", () => {
    const r = n("task_missed", { ...base, task_title: "Wipe\r\nBcc: evil@example.test" });
    expect(r.subject).not.toMatch(/[\r\n]/);
  });
  it("missing fields give safe wording", () => {
    expect(n("task_missed", {}).subject).toBe("Task missed: A task");
  });
});
