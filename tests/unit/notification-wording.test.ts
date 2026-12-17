import { describe, expect, it } from "vitest";
import { TEST_ROUTING } from "./_routing";
import { drainOutbox, type Outbox, type Sender } from "@/lib/notifications/drain";
import { renderNotification, type Message, type QueuedNotification } from "@/lib/notifications/templates";

const APP = "https://app.example.test";
const ID = "11111111-2222-4333-8444-555555555555";
const row = (over: Partial<QueuedNotification> = {}): QueuedNotification => ({
  id: "r1", kind: "overdue_manager", recipient_email: "boss@example.test", attempts: 1,
  payload: { asset_id: ID, asset_name: "Ward phone 1", facility_name: "Sunrise Lodge", timezone: "Australia/Melbourne", due_at: "2026-12-01T10:00:00Z", minutes_overdue: 150, reported_at: "2026-12-01T10:00:00Z", days: 3 },
  ...over,
});
const ov = { overdue_manager: { subject: "Please chase {asset}", intro: "{asset} at {facility} was due at {when} and is {duration} late." } };

describe("owner wording for alert e-mails", () => {
  it("with no wording saved the e-mail is exactly the built-in one", () => {
    expect(renderNotification(row(), APP, {})).toEqual(renderNotification(row(), APP));
    expect(renderNotification(row(), APP, undefined).subject).toBe("Overdue: Ward phone 1");
  });
  it("uses the owner's subject and opening text, with facts from the system", () => {
    const m = renderNotification(row(), APP, ov);
    expect(m.subject).toBe("Please chase Ward phone 1");
    expect(m.text).toMatch(/^Ward phone 1 at Sunrise Lodge was due at .* and is 2 hours late\./);
  });
  it("always adds the one real link and the footer, whatever the wording says", () => {
    const m = renderNotification(row(), APP, ov);
    expect(m.text).toContain(`See it here: ${APP}/manage/assets/${ID}`);
    expect(m.text).toContain("To stop these emails, change your alert settings");
    expect(m.text.match(/https?:\/\//g)).toHaveLength(1);
  });
  it("a name typed by a person cannot add lines to the subject", () => {
    const m = renderNotification(row({ payload: { ...row().payload, asset_name: "Phone\r\nBcc: x@evil.test" } }), APP, ov);
    expect(m.subject).not.toMatch(/[\r\n]/);
  });
  it("an unknown placeholder is dropped, not shown", () => {
    const m = renderNotification(row(), APP, { overdue_manager: { subject: "Chase {asset}{resident}", intro: "{asset} is {nonsense}late." } });
    expect(m.subject).toBe("Chase Ward phone 1");
    expect(m.text).toMatch(/^Ward phone 1 is late\./);
  });
  it("fault, inspection due and marked missing use their own time and link", () => {
    const f = renderNotification(row({ kind: "fault" }), APP, { fault: { subject: "Fault {asset}", intro: "Reported at {when} at {facility}." } });
    expect(f.text).toContain(`${APP}/manage/assets/${ID}`);
    const m = renderNotification(row({ kind: "maintenance_due" }), APP, { maintenance_due: { subject: "Due {asset}", intro: "Check {asset} now please." } });
    expect(m.text).toContain(`${APP}/manage/maintenance`);
    const x = renderNotification(row({ kind: "missing_auto" }), APP, { missing_auto: { subject: "Missing {asset}", intro: "Gone for {duration} now." } });
    expect(x.text).toMatch(/^Gone for 3 days now\./);
  });
  it("kinds that cannot be changed ignore any wording", () => {
    const base = renderNotification(row({ kind: "guest_access_ended", payload: { guest_name: "Sam", items_held: 1, ended_at: "2026-12-01T10:00:00Z", timezone: "UTC" } }), APP);
    const withOv = renderNotification(row({ kind: "guest_access_ended", payload: { guest_name: "Sam", items_held: 1, ended_at: "2026-12-01T10:00:00Z", timezone: "UTC" } }), APP, { guest_access_ended: { subject: "Hijack", intro: "Hijacked text here." } });
    expect(withOv).toEqual(base);
  });

  const drain = async (outbox: Outbox) => {
    const sent: Message[] = [];
    const sender: Sender = { async send(m) { sent.push(m); } };
    const r = await drainOutbox({ outbox, sender, appUrl: APP, routing: TEST_ROUTING });
    return { sent, r };
  };
  const queue = (extra: Partial<Outbox>): Outbox => {
    const rows = [row()];
    return { async claim() { const out = [...rows]; rows.length = 0; return out; }, async complete() {}, ...extra };
  };
  it("the worker uses the wording when it can read it", async () => {
    const { sent } = await drain(queue({ overrides: async () => ov }));
    expect(sent[0]!.subject).toBe("Please chase Ward phone 1");
  });
  it("if the wording cannot be read, e-mails still go out with the built-in text", async () => {
    const { sent, r } = await drain(queue({ overrides: async () => { throw new Error("db down"); } }));
    expect(r).toEqual({ sent: 1, failed: 0 });
    expect(sent[0]!.subject).toBe("Overdue: Ward phone 1");
  });
});
