import { describe, expect, it } from "vitest";
import { DOCK_CODE_MESSAGE, dockError, minutesPhrase, phoneFormSchema, reasonSchema, settingsSchema } from "@/lib/dock";

describe("minutesPhrase", () => {
  it("says due in / overdue by in plain words", () => {
    expect(minutesPhrase(1)).toBe("due in 1 minute");
    expect(minutesPhrase(25)).toBe("due in 25 minutes");
    expect(minutesPhrase(70)).toBe("due in 1 hour 10 minutes");
    expect(minutesPhrase(120)).toBe("due in 2 hours");
    expect(minutesPhrase(-12)).toBe("overdue by 12 minutes");
  });
});

describe("form validation", () => {
  it("needs a phone name and trims; empty optional fields become null", () => {
    expect(phoneFormSchema.safeParse({ name: "  ", phoneNumber: "", extension: "", description: "" }).success).toBe(false);
    const ok = phoneFormSchema.parse({ name: " Ward 2 ", phoneNumber: "", extension: " 204 ", description: "" });
    expect(ok).toEqual({ name: "Ward 2", phoneNumber: null, extension: "204", description: null });
  });
  it("asks for a reason", () => {
    expect(reasonSchema.safeParse("").success).toBe(false);
    expect(reasonSchema.safeParse("Screen cracked").success).toBe(true);
    expect(reasonSchema.safeParse("x".repeat(201)).success).toBe(false);
  });
  it("keeps the hold time between 10 and 300 seconds", () => {
    const base = { reminderMinutes: 30, manual: false, requireHardware: false, minBattery: null };
    expect(settingsSchema.safeParse({ ...base, seconds: 9 }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...base, seconds: 301 }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...base, seconds: 30 }).success).toBe(true);
  });
});

describe("messages", () => {
  it("shows people-written database messages and hides internals", () => {
    expect(dockError("Extension 204 is already used by another phone at this facility")).toContain("already used");
    expect(dockError('duplicate key value violates unique constraint "assets_live_extension"')).toBe("Something went wrong. Please try again.");
    expect(dockError("Not authorised")).toContain("don't have access");
    expect(dockError(undefined)).toBe("Something went wrong. Please try again.");
  });
  it("has a plain-English message for every staff-facing code, with no technical words", () => {
    for (const [code, msg] of Object.entries(DOCK_CODE_MESSAGE)) {
      expect(msg.length, code).toBeGreaterThan(10);
      expect(msg, code).not.toMatch(/database|sql|constraint|reservation_id|asset_id/i);
    }
    for (const c of ["not_allocated", "reserved", "out_of_service", "dedicated_unavailable", "no_phone_available", "not_configured", "needs_reconciliation"]) expect(DOCK_CODE_MESSAGE[c]).toBeTruthy();
  });
});
