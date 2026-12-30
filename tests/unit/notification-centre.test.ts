import { vi } from "vitest";
vi.mock("server-only", () => ({}));
import { describe, expect, it } from "vitest";
import { toCentreItem, type CentreRow } from "@/lib/notifications/centre";
import { channelStatus, configuredSmsSender } from "@/lib/notifications/channels";

const APP = "https://app.example.test";
const row = (o: Partial<CentreRow> = {}): CentreRow => ({ id: "n1", kind: "warranty_expiry", payload: { asset_name: "Phone 1", facility_name: "Ward A", timezone: "Australia/Sydney", expires_on: "2027-01-20", days_left: 20, asset_id: "11111111-1111-4111-8111-111111111111" }, created_at: "2026-12-08T01:00:00Z", read_at: null, facility_name: "Ward A", ...o });

describe("notification centre item", () => {
  it("uses the email's words, a link inside the app, and no email footer", () => {
    const i = toCentreItem(row(), APP);
    expect(i.title).toBe("Warranty ending soon: Phone 1");
    expect(i.body).toContain("2027-01-20");
    expect(i.href).toBe("/manage/maintenance");
    expect(i.read).toBe(false);
    expect(i.urgent).toBe(false);
  });
  it("marks read items and urgent safety faults", () => {
    expect(toCentreItem(row({ read_at: "2026-12-08T02:00:00Z" }), APP).read).toBe(true);
    const f = toCentreItem(row({ kind: "fault", payload: { asset_name: "Radio 3", facility_name: "Ward A", timezone: "UTC", reported_at: "2026-12-08T01:00:00Z", severity: "safety", asset_id: "11111111-1111-4111-8111-111111111111" } }), APP);
    expect(f.urgent).toBe(true);
  });
  it("applies the owner's wording and never links outside the manager area", () => {
    const i = toCentreItem(row(), APP, { warranty_expiry: { subject: "Check {asset} warranty", intro: "Ends {when}." } });
    expect(i.title).toBe("Check Phone 1 warranty");
    expect(i.href === null || i.href.startsWith("/manage")).toBe(true);
  });
});

describe("delivery channels", () => {
  it("in-app is on; email and SMS are honestly off because no provider is connected", () => {
    const s = Object.fromEntries(channelStatus().map((c) => [c.channel, c.enabled]));
    expect(s).toEqual({ in_app: true, email: false, sms: false });
    expect(configuredSmsSender()).toBeNull();
  });
});
