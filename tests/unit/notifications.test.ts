import { describe, expect, it } from "vitest";
import { drainOutbox, safeError, type Outbox, type Sender } from "@/lib/notifications/drain";
import { renderNotification, type Message, type QueuedNotification } from "@/lib/notifications/templates";
import { verifyBearer } from "@/lib/job-auth";

const APP = "https://app.example.test";
const row = (over: Partial<QueuedNotification> = {}): QueuedNotification => ({
  id: "r1", kind: "overdue_manager", recipient_email: "boss@example.test", attempts: 1,
  payload: { asset_id: "11111111-2222-4333-8444-555555555555", asset_name: "Ward phone 1", facility_name: "Sunrise Lodge", timezone: "Australia/Melbourne", due_at: "2026-12-01T10:00:00Z", minutes_overdue: 90 }, ...over,
});

/** The test mailbox: collects what would have been sent. */
class Mailbox implements Sender {
  sent: Message[] = []; failWith: unknown = null;
  async send(m: Message) { if (this.failWith) throw this.failWith; this.sent.push(m); }
}
/** An in-memory queue with the same rules the database applies to outcomes. */
class MemoryOutbox implements Outbox {
  results = new Map<string, { ok: boolean; error: string | null }>();
  constructor(private rows: QueuedNotification[]) {}
  async claim(limit: number) { const out = this.rows.filter((r) => !this.results.has(r.id) && !this.taken.has(r.id)).slice(0, limit); out.forEach((r) => this.taken.add(r.id)); return out; }
  taken = new Set<string>();
  async complete(id: string, ok: boolean, error: string | null) { this.results.set(id, { ok, error }); }
}

describe("rendering", () => {
  it("overdue: names the item and the due time in the facility's zone, links to it, holds no people", () => {
    const m = renderNotification(row(), APP);
    expect(m.to).toBe("boss@example.test");
    expect(m.subject).toBe("Overdue: Ward phone 1");
    expect(m.text).toContain("Sunrise Lodge");
    expect(m.text).toContain("01 Dec 2026, 21:00");                                  // 10:00 UTC is 21:00 in Melbourne
    expect(m.text).toContain("90 minutes overdue");
    expect(m.text).toContain(`${APP}/manage/assets/11111111-2222-4333-8444-555555555555`);
    expect(m.text).toMatch(/stop these emails/);
  });
  it("escalation to owners says so and uses hours for long delays", () => {
    const m = renderNotification(row({ kind: "overdue_owner", payload: { ...row().payload, minutes_overdue: 300 } }), APP);
    expect(m.subject).toBe("Still not returned: Ward phone 1");
    expect(m.text).toContain("5 hours overdue");
    expect(m.text).toContain("going to the owners");
  });
  it("fault alert", () => {
    const m = renderNotification(row({ kind: "fault", payload: { asset_id: "11111111-2222-4333-8444-555555555555", asset_name: "Radio", facility_name: "F", timezone: "UTC", reported_at: "2026-12-01T10:00:00Z" } }), APP);
    expect(m.subject).toBe("Fault reported: Radio");
    expect(m.text).toContain("01 Dec 2026, 10:00");
  });
  it("what a person typed can never split or forge a subject, and a bad link falls back to the dashboard", () => {
    const m = renderNotification(row({ payload: { ...row().payload, asset_name: "Phone\r\nBcc: evil@example.test\u0000", asset_id: "../../etc/passwd" } }), APP);
    expect(m.subject).not.toMatch(/[\r\n\u0000]/);
    expect(m.text).not.toContain("../");
    expect(m.text).toContain(`${APP}/manage`);
  });
  it("survives a missing time zone or a missing date", () => {
    expect(() => renderNotification(row({ payload: { asset_name: "X", timezone: "Not/AZone" } }), APP)).not.toThrow();
    expect(() => renderNotification(row({ payload: {} }), APP)).not.toThrow();
  });
});

describe("drainOutbox", () => {
  const rows = [row({ id: "a" }), row({ id: "b", kind: "fault" }), row({ id: "c", kind: "overdue_owner" })];

  it("sends every message exactly once and reports each as done", async () => {
    const outbox = new MemoryOutbox(rows), mail = new Mailbox();
    expect(await drainOutbox({ outbox, sender: mail, appUrl: APP })).toEqual({ sent: 3, failed: 0 });
    expect(mail.sent).toHaveLength(3);
    expect([...outbox.results.values()].every((r) => r.ok)).toBe(true);
    expect(await drainOutbox({ outbox, sender: mail, appUrl: APP })).toEqual({ sent: 0, failed: 0 });   // nothing left to claim
    expect(mail.sent).toHaveLength(3);
  });

  it("a provider failure is reported as failed (the queue retries it later) and does not stop the others", async () => {
    const outbox = new MemoryOutbox(rows);
    let n = 0;
    const flaky: Sender = { async send() { if (++n === 2) throw new Error("provider is down"); } };
    expect(await drainOutbox({ outbox, sender: flaky, appUrl: APP })).toEqual({ sent: 2, failed: 1 });
    expect(outbox.results.get("b")).toEqual({ ok: false, error: "Error: provider is down" });
  });

  it("errors never carry secrets or control characters, and are short", () => {
    const e = safeError(new Error("401 for key re_abcdefghijklmnopqrstuvwxyz0123456789\nretry"));
    expect(e).not.toMatch(/abcdefghijklmnop/);
    expect(e).not.toMatch(/\n/);
    expect(safeError("x ".repeat(500)).length).toBeLessThanOrEqual(200);
  });

  it("a message that cannot be rendered is reported failed rather than crashing the pass", async () => {
    const bad = { id: "z", kind: "fault", recipient_email: "x@example.test", attempts: 1, payload: null } as unknown as QueuedNotification;
    const outbox = new MemoryOutbox([bad, row({ id: "ok" })]), mail = new Mailbox();
    expect(await drainOutbox({ outbox, sender: mail, appUrl: APP })).toEqual({ sent: 1, failed: 1 });
    expect(outbox.results.get("z")!.error).toMatch(/^render:/);
  });

  it("works through large queues in bounded batches", async () => {
    const many = Array.from({ length: 95 }, (_, i) => row({ id: `m${i}` }));
    const outbox = new MemoryOutbox(many), mail = new Mailbox();
    expect(await drainOutbox({ outbox, sender: mail, appUrl: APP, batch: 20, maxBatches: 3 })).toEqual({ sent: 60, failed: 0 });
    expect(await drainOutbox({ outbox, sender: mail, appUrl: APP, batch: 20, maxBatches: 3 })).toEqual({ sent: 35, failed: 0 });
  });
});

describe("job route authentication", () => {
  const SECRET = "s".repeat(40);
  it("accepts only the exact bearer secret", () => {
    expect(verifyBearer(`Bearer ${SECRET}`, SECRET)).toBe(true);
    for (const h of [null, "", "Bearer", "Bearer ", `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(1)}`, `bearer ${SECRET}`, SECRET, `Basic ${SECRET}`]) expect(verifyBearer(h, SECRET), String(h)).toBe(false);
  });
  it("refuses everyone when no (or a weak) secret is configured", () => {
    expect(verifyBearer("Bearer anything", undefined)).toBe(false);
    expect(verifyBearer("Bearer short", "short")).toBe(false);
    expect(verifyBearer("Bearer ", "")).toBe(false);
  });
});
