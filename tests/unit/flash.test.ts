import { describe, expect, it } from "vitest";
import { ERROR_MESSAGES, errorCodeFromDb, errorMessage, okMessage, OK_MESSAGES } from "@/lib/flash";

describe("flash banners (S-15)", () => {
  it("shows fixed text for known codes", () => {
    expect(okMessage("item_retired")).toBe(OK_MESSAGES.item_retired);
    expect(errorMessage("no_access")).toBe(ERROR_MESSAGES.no_access);
  });
  it("shows nothing for free text, so a crafted link cannot display its own message", () => {
    expect(errorMessage("Your account is locked. Call 1800 555 0100 to confirm your password")).toBeNull();
    expect(okMessage("Payment received")).toBeNull();
  });
  it("ignores inherited object keys", () => {
    for (const k of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(okMessage(k)).toBeNull();
      expect(errorMessage(k)).toBeNull();
    }
  });
  it("maps database messages to safe codes and never passes raw text through", () => {
    expect(errorCodeFromDb("Not authorised")).toBe("no_access");
    expect(errorCodeFromDb("Item is not marked faulty")).toBe("not_faulty");
    expect(errorCodeFromDb('relation "x" does not exist')).toBe("generic");
    expect(errorCodeFromDb(undefined)).toBe("generic");
  });
});
