import { describe, expect, it } from "vitest";
import { renderNotification } from "@/lib/notifications/templates";

const n = (kind: "handover_reminder" | "handover_escalation", payload: Record<string, unknown>) =>
  renderNotification({ id: "1", kind, recipient_email: "m@example.test", attempts: 0, payload }, "https://app.example");
const base = { facility_name: "Rose House", timezone: "Australia/Melbourne", outgoing_shift: "AM", incoming_shift: "PM", change_at: "2026-12-07T04:00:00Z" };

describe("shift handover e-mails", () => {
  it("reminder names the shifts, local time and where to confirm", () => {
    const m = n("handover_reminder", base);
    expect(m.subject).toBe("Shift handover soon: AM to PM");
    expect(m.text).toContain("Rose House");
    expect(m.text).toContain("15:00");
    expect(m.text).toContain("https://app.example/manage/handover");
  });
  it("escalation says which side is missing and what is still out", () => {
    const m = n("handover_escalation", { ...base, missing_sides: ["incoming"], still_out: 2 });
    expect(m.subject).toBe("Shift handover not confirmed: AM to PM");
    expect(m.text).toContain("the incoming nurse");
    expect(m.text).toContain("2 items are still out with the AM shift");
  });
  it("strips control characters from shift names so a subject cannot be split", () => {
    const m = n("handover_escalation", { ...base, outgoing_shift: "AM\r\nBcc: x@evil.test", missing_sides: ["bogus"] });
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.text).toContain("both nurses");
  });
});
