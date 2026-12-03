/**
 * Banner messages shown after a button action. The address carries only a short code (`?ok=…` / `?error=…`),
 * never text, so nobody can craft a link that shows a trusted-looking message of their own (S-15).
 * Unknown codes show nothing.
 */
export const OK_MESSAGES = {
  fault_resolved: "Fault marked as resolved.",
  item_retired: "Item retired.",
  qr_rotated: "New QR token created. Print a new label: the old one no longer works.",
  item_returned: "Item marked as returned.",
  staff_reactivated: "Reactivated.",
  staff_deactivated: "Deactivated. Their sign-in no longer works.",
  kiosk_revoked: "Tablet switched off.",
  pin_unlocked: "Unblocked. The wrong attempts stay in the record.",
  staff_anonymised: "Name and Employee ID removed. The equipment history is kept.",
  item_missing: "Marked as missing. Staff cannot collect it until it is found.",
  item_recovered: "Recorded as found.",
  item_moved: "Item moved to the chosen person. Any waiting hand-over was cancelled.",
  facility_created: "Facility added. Switch to it from the menu at the top to set it up.",
  facility_updated: "Facility saved.",
  staff_assigned: "Added to that facility. They keep the same Employee ID and PIN.",
  auto_missing_saved: "Saved. Items left out that long past their due time will be marked missing automatically.",
  plan_created: "Inspection plan added.",
  inspection_recorded: "Inspection recorded.",
  note_removed: "The note was removed. The record of what happened stays.",
  plan_paused: "Inspection plan paused. It will not be due or send alerts until you resume it.",
  plan_resumed: "Inspection plan resumed.",
  alerts_saved: "Alert settings saved.",
  prefs_saved: "Your email choices were saved.",
  rules_saved: "Saved. New collections use these rules; equipment already out keeps its due time.",
} as const;

export const ERROR_MESSAGES = {
  unknown_item: "Unknown item.",
  unknown_person: "Unknown person.",
  unknown_tablet: "Unknown tablet.",
  no_access: "You don't have access to that.",
  not_faulty: "That item is not marked faulty.",
  already_retired: "That item is already retired.",
  not_checked_out: "That item is not checked out.",
  retired_item: "Retired items cannot be changed.",
  already_member: "You already belong to an organisation.",
  bad_time_zone: "That time zone isn't valid.",
  already_missing: "That item is already missing or retired.",
  not_missing: "That item is not marked missing.",
  bad_condition: "Choose the condition it was found in.",
  already_holder: "That person already has this item.",
  bad_receiver: "Choose an active staff member.",
  rules_invalid: "Those rules could not be saved. Check the hours, grace period and shifts.",
  auto_missing_invalid: "Choose a number of days between 1 and 90, or leave it blank to switch this off.",
  facility_invalid: "That facility could not be saved. Check the name (up to 120 characters).",
  already_assigned: "That person already works at that facility.",
  inactive_person: "Reactivate this person before adding them to another facility.",
  unknown_facility: "Unknown facility.",
  note_invalid: "That note could not be removed. It may already have been removed, or you may not have permission.",
  plan_invalid: "That inspection could not be saved. Check the name, how often it repeats and the checklist (up to 20 items of up to 120 characters).",
  checklist_incomplete: "Tick every checklist item to pass, or record a fail.",
  plan_paused_error: "That inspection is paused. Resume it first.",
  too_many_plans: "An item can have up to 10 active inspections.",
  deactivate_first: "Deactivate this person first, then remove their details.",
  generic: "Something went wrong. Please try again.",
} as const;

export type OkCode = keyof typeof OK_MESSAGES;
export type ErrorCode = keyof typeof ERROR_MESSAGES;

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
export const okMessage = (code: string | undefined): string | null => (code && has(OK_MESSAGES, code) ? OK_MESSAGES[code as OkCode] : null);
export const errorMessage = (code: string | undefined): string | null => (code && has(ERROR_MESSAGES, code) ? ERROR_MESSAGES[code as ErrorCode] : null);

/** Maps a raw database message to a safe code. Anything unrecognised becomes "generic". */
export function errorCodeFromDb(message: string | undefined): ErrorCode {
  if (!message) return "generic";
  if (/Not authorised/i.test(message)) return "no_access";
  if (/not marked faulty/i.test(message)) return "not_faulty";
  if (/already has this item/i.test(message)) return "already_holder";
  if (/already missing or retired/i.test(message)) return "already_missing";
  if (/not marked missing/i.test(message)) return "not_missing";
  if (/Choose the condition/i.test(message)) return "bad_condition";
  if (/active staff member/i.test(message)) return "bad_receiver";
  if (/between 1 and 90 days/i.test(message)) return "auto_missing_invalid";
  if (/Give the facility a name|up to 100 facilities/i.test(message)) return "facility_invalid";
  if (/already works at this facility/i.test(message)) return "already_assigned";
  if (/Reactivate this person/i.test(message)) return "inactive_person";
  if (/Tick every checklist item|Answer every checklist item|Choose pass or fail/i.test(message)) return "checklist_incomplete";
  if (/inspection is paused/i.test(message)) return "plan_paused_error";
  if (/up to 10 active inspections/i.test(message)) return "too_many_plans";
  if (/Give the inspection a name|Repeat every|checklist can have|Checklist items|cannot have inspections/i.test(message)) return "plan_invalid";
  if (/already retired/i.test(message)) return "already_retired";
  if (/not checked out/i.test(message)) return "not_checked_out";
  if (/Retired items cannot/i.test(message)) return "retired_item";
  if (/already belong/i.test(message)) return "already_member";
  if (/time zone/i.test(message)) return "bad_time_zone";
  return "generic";
}
