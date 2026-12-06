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

describe("moving items and archiving facilities map to plain messages", () => {
  it.each([
    ["No account has that e-mail yet. Ask them to sign up first", "admin_not_found"],
    ["That person already belongs to an organisation", "admin_has_org"],
    ["Choose the client's administrator, not yourself", "admin_not_allowed"],
    ["Choose the client's administrator, not a platform operator", "admin_not_allowed"],
    ["Unknown time zone", "client_invalid"],
    ["You can't change your own role", "team_self"],
    ["That person already has access to every facility", "team_all_access"],
    ["This job is no longer open", "job_unavailable"],
    ["This job is assigned to someone else", "job_unavailable"],
    ["Give the job a name", "job_invalid"],
    ["Retired items cannot have jobs", "job_invalid"],
    ["That person cannot take jobs", "job_no_assignee"],
    ["This item already has an open repair job", "job_duplicate"],
    ["Only an available item can be moved. Return it or resolve its fault first", "move_not_available"],
    ["Choose a different facility", "move_same_facility"],
    ["This is the last active facility, so it cannot be archived", "archive_last_facility"],
    ["Something is still checked out. Return it first", "archive_blocked"],
    ["A hand-over is still pending. Wait for it to finish or cancel it first", "archive_blocked"],
    ["Type the facility name exactly to confirm", "archive_name_mismatch"],
    ["This facility has been archived, so nothing new can be added to it.", "facility_is_archived"],
    ["This facility is already archived", "facility_is_archived"],
  ])("%s", (message, code) => {
    expect(errorCodeFromDb(message)).toBe(code);
    expect(errorMessage(code)).toBeTruthy();
  });
  it("has confirmation text for both successes", () => {
    expect(okMessage("asset_moved")).toMatch(/new label/);
    expect(okMessage("facility_archived")).toMatch(/history is kept/i);
  });
});
