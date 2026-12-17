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
  due_extended: "Due time extended.",
  handover_confirmed: "Handover confirmed. It is kept in the handover history.",
  handover_settings_saved: "Handover reminder settings saved.",
  item_recovered: "Recorded as found.",
  item_moved: "Item moved to the chosen person. Any waiting hand-over was cancelled.",
  badge_saved: "Badge saved. They can now tap it, then enter their PIN.",
  badge_removed: "Badge switched off. It no longer signs anyone in.",
  staff_passkeys_revoked: "Passkeys switched off. They can still sign in with their Employee ID and PIN.",
  upgrade_requested: "Thanks. We have recorded your request. The people who manage your plan can see it.",
  upgrade_already_requested: "You have already asked about this. Your request is with the people who manage your plan.",
  upgrade_can_do_yourself: "You can change the plan yourself. Choose a plan below.",
  badge_signin_on: "Badge sign-in is on for this facility. Staff with a registered badge can tap it, then enter their PIN.",
  badge_signin_off: "Badge sign-in is off for this facility. Everyone signs in with their Employee ID and PIN.",
  client_created: "Client set up. Their administrator can now sign in and will see the organisation. You are its owner.",
  member_role_saved: "Role saved. It applies the next time they open a page.",
  member_access_saved: "Facility access saved.",
  facility_created: "Facility added. Switch to it from the menu at the top to set it up.",
  facility_updated: "Facility saved.",
  staff_assigned: "Added to that facility. They keep the same Employee ID and PIN.",
  auto_missing_saved: "Saved. Items left out that long past their due time will be marked missing automatically.",
  plan_created: "Inspection plan added.",
  inspection_recorded: "Inspection recorded.",
  job_created: "Job created.",
  job_received: "You have taken this job.",
  job_assigned: "Job assigned.",
  job_cancelled: "Job cancelled.",
  job_completed: "Job completed. Thank you.",
  asset_moved: "Item moved. Print its new label from the Labels page; the old label no longer works.",
  facility_archived: "Facility archived. Its history is kept.",
  note_removed: "The note was removed. The record of what happened stays.",
  plan_paused: "Inspection plan paused. It will not be due or send alerts until you resume it.",
  plan_resumed: "Inspection plan resumed.",
  plan_template_set: "Staff can now do this inspection from the item's QR label, using the template.",
  plan_photo_on: "Staff must now add at least one photo to finish this inspection.",
  plan_photo_off: "Photos are now optional for this inspection.",
  flag_resolved: "Review item resolved. Your note is kept with it.",
  run_verified: "Inspection verified.",
  run_not_accepted: "Recorded as not accepted. The item and the inspection are unchanged; raise a job if something needs fixing.",
  photo_kept: "The photo will be kept beyond 12 months.",
  photo_unkept: "The photo will be deleted when it is 12 months old.",
  plan_template_removed: "The template was removed from this inspection. Staff can no longer do it from the label.",
  plan_type_set: "Saved. The type is shown on the inspection list.",
  warranty_saved: "Warranty date saved.",
  alerts_saved: "Alert settings saved.",
  prefs_saved: "Your email choices were saved.",
  routes_saved: "Saved. Each kind of alert now goes to the people you chose. Where nobody is chosen it goes to everyone who manages this facility.",
  marketing_on: "Thanks. You will get occasional news and offers from Asset Tap. Every email has an unsubscribe link.",
  marketing_off: "Done. You will not get news and offers from Asset Tap.",
  rules_saved: "Saved. New collections use these rules; equipment already out keeps its due time.",
} as const;

export const ERROR_MESSAGES = {
  upgrade_request_failed: "We could not record your request. Please try again.",
  upgrade_rate_limited: "You have sent several requests today. Please try again tomorrow.",
  unknown_item: "Unknown item.",
  extend_invalid: "Choose how much longer (up to 7 days from now) and give a short reason.",
  handover_none: "There is no shift handover at the moment. A handover can be confirmed from an hour before the change until four hours after it.",
  handover_done: "That side of the handover has already been confirmed.",
  handover_invalid: "Choose whether you are finishing or starting your shift.",
  handover_settings_invalid: "The reminder must be 0 to 240 minutes before the change, and escalation 5 to 480 minutes after it.",
  unknown_person: "Unknown person.",
  unknown_tablet: "Unknown tablet.",
  no_access: "You don't have access to that.",
  client_invalid: "Check the client name, the first facility, the time zone and the e-mail address.",
  admin_not_found: "No account has that e-mail yet. Ask them to sign up first, then try again.",
  admin_has_org: "That person already belongs to an organisation, so they can't be made this client's administrator.",
  admin_not_allowed: "Choose the client's own administrator: not yourself and not another platform operator.",
  team_invalid: "Choose a person and a role from the list.",
  team_self: "You can't change your own role.",
  team_all_access: "Owners and administrators already have access to every facility.",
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
  route_invalid: "Choose people who manage this facility (up to 25), then try again.",
  rules_invalid: "Those rules could not be saved. Check the hours, grace period and shifts.",
  auto_missing_invalid: "Choose a number of days between 1 and 90, or leave it blank to switch this off.",
  facility_invalid: "That facility could not be saved. Check the name (up to 120 characters).",
  already_assigned: "That person already works at that facility.",
  inactive_person: "Reactivate this person before adding them to another facility.",
  unknown_facility: "Unknown facility.",
  job_unavailable: "That job is no longer open, or it is assigned to someone else.",
  job_invalid: "That job could not be saved. Give it a name of up to 80 characters and choose a priority.",
  job_no_assignee: "That person cannot take jobs at this facility.",
  job_duplicate: "This item already has an open repair job.",
  move_not_available: "Only an available item can be moved. Return it or resolve its fault first.",
  move_same_facility: "Choose a different facility.",
  archive_blocked: "This facility can't be archived yet. Something is still checked out or a hand-over is pending.",
  archive_last_facility: "This is the last active facility, so it can't be archived.",
  archive_name_mismatch: "Type the facility name exactly as shown to confirm.",
  facility_is_archived: "That facility has been archived, so nothing new can be added to it.",
  note_invalid: "That note could not be removed. It may already have been removed, or you may not have permission.",
  plan_invalid: "That inspection could not be saved. Check the name, how often it repeats and the checklist (up to 20 items of up to 120 characters).",
  checklist_incomplete: "Tick every checklist item to pass, or record a fail.",
  plan_paused_error: "That inspection is paused. Resume it first.",
  flag_note_invalid: "Write a short note (5 to 300 characters) saying what you found.",
  flag_already_resolved: "That review item was already resolved.",
  run_already_reviewed: "This inspection has already been reviewed.",
  run_review_invalid: "That could not be saved. If you are not accepting it, say why (at least 5 characters).",
  photo_unavailable: "That photo is no longer available.",
  plan_template_invalid: "That template can't be used here. Choose a published inspection template for this facility. Templates also need to be part of your plan.",
  plan_type_invalid: "Choose inspection, service or calibration.",
  warranty_invalid: "Choose a warranty end date between 2000 and 2100.",
  feature_locked: "That is not part of your current plan. Open Plan and billing to see the plans that include it.",
  too_many_plans: "An item can have up to 10 active inspections.",
  deactivate_first: "Deactivate this person first, then remove their details.",
  badge_invalid: "That doesn't look like a badge number. Tap the badge on the reader, or type the number printed on it (letters A-F and digits only).",
  badge_taken: "That badge is already registered to someone else. Remove it from them first.",
  badge_none: "This person has no badge.",
  badge_inactive: "Switch this person back on before giving them a badge.",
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
  if (/sign up first/i.test(message)) return "admin_not_found";
  if (/already belongs to an organisation/i.test(message)) return "admin_has_org";
  if (/not yourself|platform operator/i.test(message)) return "admin_not_allowed";
  if (/manage this facility|Choose up to 25|Choose who should get/i.test(message)) return "route_invalid";
  if (/Give the client a name|facility a name|Unknown time zone|e-mail address/i.test(message)) return "client_invalid";
  if (/change your own role/i.test(message)) return "team_self";
  if (/already has access to every facility/i.test(message)) return "team_all_access";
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
  if (/already registered to someone else/i.test(message)) return "badge_taken";
  if (/has no badge/i.test(message)) return "badge_none";
  if (/before giving them a badge/i.test(message)) return "badge_inactive";
  if (/Invalid badge/i.test(message)) return "badge_invalid";
  if (/Tick every checklist item|Answer every checklist item|Choose pass or fail/i.test(message)) return "checklist_incomplete";
  if (/inspection is paused/i.test(message)) return "plan_paused_error";
  if (/already resolved/i.test(message)) return "flag_already_resolved";
  if (/already been reviewed/i.test(message)) return "run_already_reviewed";
  if (/short note \(5 to 300|Say why it was not accepted|Choose verified|up to 300 characters/i.test(message)) return "flag_note_invalid";
  if (/photo is no longer available/i.test(message)) return "photo_unavailable";
  if (/inspection template|no published version|Templates are not part/i.test(message)) return "plan_template_invalid";
  if (/inspection, service or calibration/i.test(message)) return "plan_type_invalid";
  if (/warranty end date/i.test(message)) return "warranty_invalid";
  if (/is not included in your .* plan/i.test(message)) return "feature_locked";
  if (/up to 10 active inspections/i.test(message)) return "too_many_plans";
  if (/Give the inspection a name|Repeat every|checklist can have|Checklist items|cannot have inspections/i.test(message)) return "plan_invalid";
  if (/no longer open|assigned to someone else|already finished/i.test(message)) return "job_unavailable";
  if (/Give the job a name|Choose repair or other|Choose a priority|Retired items cannot have jobs/i.test(message)) return "job_invalid";
  if (/cannot take jobs/i.test(message)) return "job_no_assignee";
  if (/already has an open repair job/i.test(message)) return "job_duplicate";
  if (/Only an available item/i.test(message)) return "move_not_available";
  if (/Choose a different facility/i.test(message)) return "move_same_facility";
  if (/last active facility/i.test(message)) return "archive_last_facility";
  if (/still checked out|hand-over is still pending/i.test(message)) return "archive_blocked";
  if (/Type the facility name exactly/i.test(message)) return "archive_name_mismatch";
  if (/has been archived|already archived/i.test(message)) return "facility_is_archived";
  if (/already retired/i.test(message)) return "already_retired";
  if (/not checked out/i.test(message)) return "not_checked_out";
  if (/Retired items cannot/i.test(message)) return "retired_item";
  if (/already belong/i.test(message)) return "already_member";
  if (/time zone/i.test(message)) return "bad_time_zone";
  return "generic";
}
