import { z } from "zod";

const text = (max: number, label: string) => z.string().trim().min(1, `Enter ${label}`).max(max, `${label} is too long`);

/** Messages for the codes the equipment-allocation functions can return to staff. Plain English, no internals. */
export const DOCK_CODE_MESSAGE: Record<string, string> = {
  not_allocated: "This item is set aside for someone else. Ask a manager if you need it.",
  reserved: "This item has just been set aside for a colleague. Try again in a moment or choose another.",
  out_of_service: "This item has been taken out of service. Please tell a manager.",
  dedicated_unavailable: "Your phone isn't available right now. Please contact your manager.",
  no_phone_available: "No phone is free right now. Please wait a moment or ask your manager.",
  not_configured: "No phone has been set up for your role yet. Please ask your manager.",
  needs_reconciliation: "Your last phone request needs a manager to check it. Please see your manager.",
  already_holding: "You already have a phone. Please return it first.",
  reservation_ended: "That request has ended. Please ask for your phone again.",
  no_reservation: "You don't have a phone reserved.",
  busy: "Someone else just took that phone. Please try again.",
  phone_not_set_up: "This phone has not been set up for use yet. Please ask your manager.",
  other_station: "Your phone belongs to a different station. Please go to your station, or ask your manager.",
  dock_required: "This phone is released by its dock. Please use the dock, or ask your manager.",
  telemetry_not_ready: "The dock cannot confirm this phone is ready. Please ask your manager to give you the phone.",
  return_not_verified: "The dock cannot confirm the phone is back, the door closed and locked. Close the door and try again, or tell your manager.",
};

export const DOCK_MODELS = ["dect", "android"] as const;
export const DOCK_MODEL_LABEL: Record<string, string> = { dect: "AssetTap Dock DECT", android: "AssetTap Dock Android", generic: "Record only" };
export const HANDSET_LABEL: Record<string, string> = { dect: "DECT handset", android: "Android phone" };
/** The database accepts 1 to 48 compartments per dock. */
export const DOCK_MIN_BAYS = 1;
export const DOCK_MAX_BAYS = 48;
export const TELEMETRY_LABEL: Record<string, string> = {
  fresh: "Ready", stale: "No recent report", unknown: "Not reported yet", offline: "Dock offline", sensor_fault: "Sensor fault",
  door_lock_fault: "Door or lock problem", not_present: "Phone not in place", not_applicable: "Not controlled by a dock",
};
export const EMERGENCY_STATES: Record<string, string> = {
  unknown: "I don't know what the dock was doing", dock_offline: "The dock was offline", power_failure: "Power failure", door_stuck: "A door was stuck",
};
export const dockCreateSchema = z.object({
  name: text(60, "a dock name"),
  model: z.enum(DOCK_MODELS, { message: "Choose AssetTap Dock DECT or Android" }),
  capacity: z.coerce.number().int(`Compartments must be a whole number from ${DOCK_MIN_BAYS} to ${DOCK_MAX_BAYS}`)
    .min(DOCK_MIN_BAYS, `A dock holds at least ${DOCK_MIN_BAYS} compartment`).max(DOCK_MAX_BAYS, `A dock holds at most ${DOCK_MAX_BAYS} compartments`),
});

export interface DockReservation {
  reservation_id: string;
  status: string;
  policy: string;
  existing?: boolean;
  expires_at: string;
  seconds_left: number;
  asset: { id: string; name: string; short_code: string; extension: string | null; phone_number: string | null };
  bay: { dock_id: string; dock: string; bay_no: number } | null;
}

export interface DockReminder {
  asset_id: string; name: string; short_code: string; due_at: string; minutes_left: number; state: "overdue" | "due_soon";
  bay: { dock: string; bay_no: number } | null;
}

export interface DockHolding {
  asset_id: string; name: string; short_code: string; extension: string | null; due_at: string | null; minutes_left: number | null;
  state: "overdue" | "ok"; bay: { dock: string; bay_no: number } | null;
}

export const POLICY_LABEL: Record<string, string> = {
  temporary: "Temporary assignment", dedicated_staff: "Your own phone", dedicated_role: "Phone for your role", shared_pool: "Shared role pool",
  general_pool: "General pool", fallback_pool: "Approved fallback pool", manual_selection: "Chosen by you",
};

/** "3 minutes", "1 hour 10 minutes", or "overdue by 12 minutes" */
export function minutesPhrase(minutes: number): string {
  const m = Math.abs(Math.round(minutes));
  const h = Math.floor(m / 60), r = m % 60;
  const body = h > 0 ? `${h} hour${h === 1 ? "" : "s"}${r ? ` ${r} minute${r === 1 ? "" : "s"}` : ""}` : `${m} minute${m === 1 ? "" : "s"}`;
  return minutes < 0 ? `overdue by ${body}` : `due in ${body}`;
}

/** What a manager may type on the equipment forms. Everything is re-validated in the database; these only give friendly errors first. */
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : null));
export const phoneFormSchema = z.object({
  name: text(120, "a phone name"),
  phoneNumber: optionalText(24),
  extension: optionalText(12),
  description: optionalText(200),
});
export const reasonSchema = z.string().trim().min(3, "Enter a short reason").max(200, "Keep the reason under 200 characters");
export const PHONE_STATES = ["faulty", "out_of_service", "in_service", "retired"] as const;
export const phoneStateSchema = z.enum(PHONE_STATES);
export const ALLOCATION_MODES = ["dedicated", "restricted", "pool", "none"] as const;
export const settingsSchema = z.object({
  seconds: z.coerce.number().int().min(10, "At least 10 seconds").max(300, "At most 300 seconds"),
  reminderMinutes: z.coerce.number().int().min(0).max(240),
  manual: z.boolean(),
  requireHardware: z.boolean(),
  minBattery: z.coerce.number().int().min(0).max(100).nullable(),
});

/** Database messages that were written for people are shown; anything that looks like an internal is replaced. */
export function dockError(message: string | undefined): string {
  if (!message) return "Something went wrong. Please try again.";
  if (/Not authorised/i.test(message)) return "You don't have access to do that for this facility.";
  if (/violates|constraint|function|relation|column|syntax|permission denied|schema|duplicate key/i.test(message) || message.length > 220) return "Something went wrong. Please try again.";
  return message;
}
