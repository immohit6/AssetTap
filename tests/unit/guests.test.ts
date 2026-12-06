import { describe, expect, it } from "vitest";
import { GUEST_REF_REGEX, generateGuestRef, guestFormSchema, presetWindow, resolveWindow } from "@/lib/guests";
import { renderNotification } from "@/lib/notifications/templates";

const base = { name: "Sam", category: "temporary", preset: "8h", categories: ["phone"], assetIds: [] };

describe("guest Employee IDs", () => {
  it("are G- plus six look-alike-free characters, and differ from each other", () => {
    const ids = new Set(Array.from({ length: 500 }, generateGuestRef));
    for (const id of ids) expect(id).toMatch(GUEST_REF_REGEX);
    expect(ids.size).toBeGreaterThan(495);
  });
});

describe("presets", () => {
  it("run for exactly 8h, 12h, 24h and 7 days from the start", () => {
    const start = new Date("2026-12-06T00:00:00Z");
    expect(presetWindow("8h", start).expiresAt!.getTime() - start.getTime()).toBe(8 * 3_600_000);
    expect(presetWindow("12h", start).expiresAt!.getTime() - start.getTime()).toBe(12 * 3_600_000);
    expect(presetWindow("24h", start).expiresAt!.getTime() - start.getTime()).toBe(24 * 3_600_000);
    expect(presetWindow("7d", start).expiresAt!.getTime() - start.getTime()).toBe(7 * 86_400_000);
    expect(presetWindow("custom", start).expiresAt).toBeNull();
  });
  it("a preset starts at a later chosen start, never in the past", () => {
    const now = new Date("2026-12-06T00:00:00Z");
    const later = new Date("2026-12-07T09:00:00Z");
    expect(resolveWindow({ preset: "8h", startsAt: later }, now).startsAt).toEqual(later);
    expect(resolveWindow({ preset: "8h", startsAt: new Date("2026-12-01T00:00:00Z") }, now).startsAt).toEqual(now);
  });
});

describe("the add-guest form", () => {
  it("accepts a minimal valid guest", () => expect(guestFormSchema.safeParse(base).success).toBe(true));
  it("needs an agency name for agency staff", () => expect(guestFormSchema.safeParse({ ...base, category: "agency" }).success).toBe(false));
  it("needs some equipment", () => expect(guestFormSchema.safeParse({ ...base, categories: [] }).success).toBe(false));
  it("leaves 'permanent' to the database, and refuses a missing custom window, a reversed window and more than 90 days", () => {
    expect(guestFormSchema.safeParse({ ...base, category: "permanent" }).success).toBe(true);   // the database decides who may add permanent staff
    expect(guestFormSchema.safeParse({ ...base, preset: "custom" }).success).toBe(false);
    expect(guestFormSchema.safeParse({ ...base, preset: "custom", startsAt: "2026-12-07T00:00:00Z", expiresAt: "2026-12-06T00:00:00Z" }).success).toBe(false);
    expect(guestFormSchema.safeParse({ ...base, preset: "custom", startsAt: "2026-12-07T00:00:00Z", expiresAt: "2027-06-06T00:00:00Z" }).success).toBe(false);
    expect(guestFormSchema.safeParse({ ...base, preset: "custom", startsAt: "2026-12-07T00:00:00Z", expiresAt: "2026-12-14T00:00:00Z" }).success).toBe(true);
  });
  it("refuses bad asset ids and an unknown category", () => {
    expect(guestFormSchema.safeParse({ ...base, assetIds: ["nope"] }).success).toBe(false);
    expect(guestFormSchema.safeParse({ ...base, category: "casual" }).success).toBe(false);
  });
});

describe("the guest expiry e-mail", () => {
  const n = (payload: Record<string, unknown>) => renderNotification({ id: "1", kind: "guest_access_ended", recipient_email: "m@example.test", attempts: 0, payload }, "https://app.example");
  it("names the guest and the count, and says nothing is returned automatically", () => {
    const m = n({ guest_name: "Alex\nBcc: x@evil.test", facility_name: "Site", timezone: "Australia/Sydney", ended_at: "2026-12-06T01:00:00Z", items_held: 2, revoked: false });
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.subject).toContain("Guest access ended");
    expect(m.text).toContain("still hold 2 items");
    expect(m.text).toContain("Nothing has been returned automatically");
    expect(m.text).toContain("https://app.example/manage/guests");
  });
  it("says revoked when revoked, and singular for one item", () => {
    const m = n({ guest_name: "Alex", items_held: 1, revoked: true, ended_at: "2026-12-06T01:00:00Z", timezone: "UTC" });
    expect(m.subject).toContain("revoked");
    expect(m.text).toContain("1 item.");
  });
});
