import { describe, expect, it } from "vitest";
import { renderNotification } from "@/lib/notifications/templates";

const n = (payload: Record<string, unknown>) => renderNotification({ id: "1", kind: "asset_quarantined", recipient_email: "m@example.test", payload, attempts: 0 }, "https://app.example");
describe("quarantine e-mail", () => {
  it("names the item, severity and place, and links to the quarantine page", () => {
    const r = n({ asset_name: "Phone 3", facility_name: "Rose Court", timezone: "Australia/Sydney", severity: "safety", placed_at: "2027-04-06T20:00:00Z" });
    expect(r.subject).toBe("Safety quarantine: Phone 3");
    expect(r.text).toContain("Rose Court");
    expect(r.text).toContain("https://app.example/manage/quarantine");
  });
  it("cannot be used to split the subject", () => {
    expect(n({ asset_name: "Phone\r\nBcc: x@example.test", severity: "major" }).subject).not.toMatch(/[\r\n]/);
  });
});
