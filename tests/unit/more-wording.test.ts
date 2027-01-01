import { describe, expect, it } from "vitest";
import { EDITABLE_KINDS, renderNotification, type QueuedNotification } from "@/lib/notifications/templates";
import { SAMPLE_PAYLOADS } from "@/lib/notifications/wording";

const mk = (kind: string): QueuedNotification => ({ id: "1", kind: kind as QueuedNotification["kind"], recipient_email: "m@example.test", attempts: 0, payload: SAMPLE_PAYLOADS[kind]! });
const LINKS: Record<string, string> = { task_reminder: "/manage/tasks", task_missed: "/manage/tasks", task_escalation: "/manage/tasks", asset_quarantined: "/manage/quarantine", warranty_expiry: "/manage/maintenance" };

describe("custom wording for the five new e-mails", () => {
  it.each(Object.keys(LINKS))("%s uses the owner's words, fills the placeholders, and always adds the one real link and the footer", (kind) => {
    const m = renderNotification(mk(kind), "https://app.example", { [kind]: { subject: "Re {task} {asset}", intro: "At {facility} by {when}, {duration}. {unknown}" } });
    expect(m.subject).toMatch(/^Re /);
    expect(m.text).toContain("Rose Court");
    expect(m.text).not.toContain("{");
    expect(m.text).toContain(`https://app.example${LINKS[kind]}`);
    expect(m.text).toContain("You get this because");
    expect(m.subject).not.toMatch(/[\r\n]/);
  });
  it("without custom wording, the built-in text is unchanged", () => {
    expect(renderNotification(mk("warranty_expiry"), "https://app.example").subject).toBe("Warranty ending soon: Phone 4");
    expect(renderNotification(mk("task_missed"), "https://app.example").subject).toBe("Task missed: Wipe handsets");
  });
  it("every editable kind has an example for the preview", () => {
    for (const k of EDITABLE_KINDS) expect(SAMPLE_PAYLOADS[k], k).toBeTruthy();
  });
});
