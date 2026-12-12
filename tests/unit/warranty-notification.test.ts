import { describe, expect, it } from "vitest";
import { renderNotification, type QueuedNotification } from "@/lib/notifications/templates";

const n = (p: Record<string, unknown>): QueuedNotification => ({ id: "1", kind: "warranty_expiry", recipient_email: "m@example.test", attempts: 0, payload: { asset_name: "Phone 1", facility_name: "North", timezone: "Australia/Sydney", expires_on: "2027-01-20", days_left: 20, ...p } });

describe("warranty expiry email", () => {
  it("says what ends, when, and that nothing changes", () => {
    const m = renderNotification(n({}), "https://app.example.test");
    expect(m.subject).toBe("Warranty ending soon: Phone 1");
    expect(m.text).toContain("ends on 2027-01-20 (in 20 days)");
    expect(m.text).toContain("stays available to use");
    expect(m.text).toContain("https://app.example.test/manage/maintenance");
  });
  it("handles today and tomorrow, and cannot be used to split the subject", () => {
    expect(renderNotification(n({ days_left: 0 }), "https://a.test").text).toContain("(today)");
    expect(renderNotification(n({ days_left: 1 }), "https://a.test").text).toContain("(tomorrow)");
    expect(renderNotification(n({ asset_name: "Phone\r\nBcc: x@example.test" }), "https://a.test").subject).not.toMatch(/[\r\n]/);
  });
});
