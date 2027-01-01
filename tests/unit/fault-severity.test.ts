import { describe, expect, it } from "vitest";
import { composeFaultNote } from "@/lib/fault-note";
import { renderNotification } from "@/lib/notifications/templates";

describe("fault severity in the note", () => {
  it("puts the fixed words first, only for known severities", () => {
    expect(composeFaultNote("Battery problem", "dies fast", "safety")).toBe("Possible safety concern. Battery problem: dies fast");
    expect(composeFaultNote(undefined, undefined, "major")).toBe("Major problem");
    expect(composeFaultNote(undefined, "cracked", "minor")).toBe("Minor problem. cracked");
    expect(composeFaultNote(undefined, "cracked", "<script>")).toBe("cracked");
    expect(composeFaultNote(undefined, undefined, "bogus")).toBeUndefined();
  });
  it("the note never exceeds the limit", () => { expect(composeFaultNote("x".repeat(150), "y".repeat(150), "safety")!.length).toBe(200); });
});
describe("safety fault e-mail", () => {
  const n = { id: "1", kind: "fault" as const, recipient_email: "m@example.test", attempts: 0, payload: { asset_name: "Phone 1", facility_name: "North", timezone: "Australia/Sydney", reported_at: "2027-03-01T05:00:00Z", severity: "safety" } };
  it("says possible safety concern and cannot be replaced by custom wording", () => {
    const m = renderNotification(n, "https://a.test", { fault: { subject: "Meh {asset}", intro: "Nothing to see at {facility}." } });
    expect(m.subject).toBe("Possible safety concern: Phone 1");
    expect(m.text).toContain("quarantine");
  });
});
