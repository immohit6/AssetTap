import "server-only";
import { headers } from "next/headers";
import { adminClient } from "@/lib/supabase/admin";
import type { DockHolding, DockReminder, DockReservation } from "@/lib/dock";
import { serverEnv } from "@/lib/env";
import { hashBadge, hashSetupCode, hashSignIn, hashStaffRef } from "@/lib/pin";
import { pinProblem } from "@/lib/pin-rules";
import { clientIpFromHeaders } from "@/lib/ip";
import { logServerError } from "@/lib/log";
import { sourceKeyFromIp } from "@/lib/tokens";

export type StaffAction = "lookup" | "collect" | "return" | "report_fault" | "offer_transfer" | "accept_transfer" | "decline_transfer" | "cancel_transfer"
  | "reserve_phone" | "cancel_reservation" | "begin_return" | "smart_exit" | "handover_confirm";

export interface ShiftOption { name: string; ends_at: string; double_until: string | null }

export interface StaffActionResult {
  ok: boolean;
  code?: string;
  message?: string;
  action?: StaffAction;
  at?: string;
  timezone?: string;
  facility_name?: string;
  staff_name?: string;
  /** Successful lookups only: an opaque, stable reference to this person (same for PIN and passkey sign-in). A label for restoring a draft; it grants nothing. */
  staff_ref?: string;
  /** Guests only: true once their access has ended, so they can only return what they hold. */
  return_only?: boolean;
  /** Guests only: when their current access ends (or ended). */
  access_expires_at?: string | null;
  state?: "available" | "held_by_you" | "held_by_other" | "faulty" | "retired" | "missing" | "inspection_due" | "transfer_offered_to_you";
  transfer?: { id: string; direction: "incoming" | "outgoing"; other_name: string; expires_at: string } | null;
  incoming?: { transfer_id: string; asset_id: string; name: string; short_code: string; from_name: string; expires_at: string }[];
  outgoing?: { transfer_id: string; asset_id: string; name: string; short_code: string; to_name: string; expires_at: string }[];
  asset?: { id: string; name: string; short_code: string };
  /** During a handover overlap: the shifts running now, so the person can say which one they are on. */
  shift_options?: ShiftOption[];
  /** Shared tablet sign-in: the shift handover under way, if any, and the sides already confirmed. */
  handover?: { outgoing_shift: string; incoming_shift: string; change_at: string; confirmed: ("outgoing" | "incoming")[] } | null;
  /** After a handover confirmation: which side was confirmed. */
  side?: "outgoing" | "incoming";
  /** After a collect: when the item is due back. */
  due_at?: string | null;
  /** Equipment allocation (only present where a manager has set it up). */
  allocation_enabled?: boolean;
  reservation?: DockReservation | null;
  reservation_id?: string;
  seconds_left?: number;
  expires_at?: string;
  bay?: DockReservation["bay"];
  reminders?: DockReminder[];
  holding?: DockHolding[];
  holding_count?: number;
  cancelled?: boolean;
  held?: { id: string; name: string; category: string; short_code: string; checked_out_at: string }[];
  available?: { id: string; name: string; category: string; short_code: string }[];
}

const GENERIC: StaffActionResult = { ok: false, code: "server_error", message: "Something went wrong. Please try again." };

export async function requestSourceKey(): Promise<string> {
  const h = await headers();
  return sourceKeyFromIp(clientIpFromHeaders((name) => h.get(name)));
}

const BADGE_FAILED = "That badge or PIN didn't work. Try again, or sign in with your Employee ID.";

/**
 * Turns a tapped badge into the Employee ID it belongs to (only where a manager switched badge sign-in on). The badge number is
 * hashed here with the server-only pepper; the database never sees it. The caller still has to supply the PIN, so a badge on its own
 * proves nothing. `facilityId` must come from the server's own lookup of the label or tablet, never from the browser.
 */
async function resolveBadge(input: { facilityId: string; orgId: string; badge: string; kioskId?: string }): Promise<{ employeeRef: string } | StaffActionResult> {
  try {
    const { data, error } = await adminClient().rpc("resolve_badge", {
      p_facility_id: input.facilityId,
      p_badge_hash: hashBadge(serverEnv().PIN_PEPPER, input.orgId, input.badge),
      p_source_key: await requestSourceKey(),
      p_kiosk_id: input.kioskId ?? null,
    });
    if (error || !data) {
      logServerError("resolve_badge_failed", error);
      return GENERIC;
    }
    const r = data as StaffActionResult & { employee_ref?: string };
    if (r.ok && r.employee_ref) return { employeeRef: r.employee_ref };
    return r.ok ? { ok: false, code: "invalid_pin", message: BADGE_FAILED } : r;
  } catch (e) {
    logServerError("resolve_badge_threw", e);
    return GENERIC;
  }
}

/**
 * The only way staff actions reach the database: one SECURITY DEFINER function, service role, server side.
 * The PIN is hashed here with the server-only pepper; the database never sees the PIN itself.
 * Sign in with an Employee ID, or with a badge number plus `facilityId` (then the badge is turned into the Employee ID first).
 */
export async function performAssetAction(input: {
  action: StaffAction;
  orgId: string;
  employeeRef?: string;
  badge?: string;
  facilityId?: string;
  pin: string;
  idempotencyKey: string;
  qrToken?: string;
  kioskId?: string;
  assetId?: string;
  note?: string;
  toRef?: string;
  /** A shift name from `shift_options`, optionally followed by "|double". The database ignores a shift that isn't running. */
  shiftChoice?: string;
}): Promise<StaffActionResult> {
  let employeeRef = input.employeeRef;
  if (input.badge) {
    if (!input.facilityId) return GENERIC;
    const who = await resolveBadge({ facilityId: input.facilityId, orgId: input.orgId, badge: input.badge, kioskId: input.kioskId });
    if (!("employeeRef" in who)) return who;
    employeeRef = who.employeeRef;
  }
  if (!employeeRef) return { ok: false, code: "bad_request", message: "Please try again." };
  try {
    const { data, error } = await adminClient().rpc("perform_asset_action", {
      p_action: input.action,
      p_employee_ref: employeeRef,
      p_pin_hash: hashSignIn(serverEnv().PIN_PEPPER, input.orgId, employeeRef, input.pin),
      p_idempotency_key: input.idempotencyKey,
      p_source_key: await requestSourceKey(),
      p_qr_token: input.qrToken ?? null,
      p_kiosk_id: input.kioskId ?? null,
      p_asset_id: input.assetId ?? null,
      p_note: input.note ?? null,
      p_to_ref: input.toRef ?? null,
      p_shift_choice: input.shiftChoice ?? null,
    });
    if (error || !data) {
      logServerError("perform_asset_action_failed", error);
      return GENERIC;
    }
    const r = data as StaffActionResult;
    if (input.action === "lookup" && r.ok) r.staff_ref = hashStaffRef(serverEnv().PIN_PEPPER, input.orgId, employeeRef);
    // Same words whether the badge was unknown or the PIN was wrong, so nobody can use the message to test badges.
    return input.badge && r.code === "invalid_pin" ? { ...r, message: BADGE_FAILED } : r;
  } catch (e) {
    logServerError("perform_asset_action_threw", e);
    return GENERIC;
  }
}

/**
 * First-time PIN setup: the Employee ID plus the one-time code a manager issued, and the PIN the person chose.
 * Obvious PINs are refused here, before anything is sent. Failures are counted and rate limited in the database.
 */
export async function completePinSetup(input: { facilityId: string; orgId: string; employeeRef: string; setupCode: string; pin: string }): Promise<StaffActionResult> {
  const problem = pinProblem(input.pin, input.employeeRef);
  if (problem) return { ok: false, code: "weak_pin", message: problem };
  try {
    const pepper = serverEnv().PIN_PEPPER;
    const { data, error } = await adminClient().rpc("complete_pin_setup", {
      p_facility_id: input.facilityId,
      p_employee_ref: input.employeeRef,
      p_setup_hash: hashSetupCode(pepper, input.orgId, input.employeeRef, input.setupCode),
      p_pin_hash: hashSignIn(pepper, input.orgId, input.employeeRef, input.pin),
      p_source_key: await requestSourceKey(),
    });
    if (error || !data) {
      logServerError("complete_pin_setup_failed", error);
      return GENERIC;
    }
    return data as StaffActionResult;
  } catch (e) {
    logServerError("complete_pin_setup_threw", e);
    return GENERIC;
  }
}

export interface InspectionPlanInfo { plan_id: string; title: string; due_at: string; overdue: boolean }

/** Before any sign-in: the inspections with a template for this item (titles and due dates only). Empty on any error. */
export async function inspectionPlansForAsset(qrToken: string): Promise<InspectionPlanInfo[]> {
  try {
    const { data, error } = await adminClient().rpc("inspection_plans_for_asset", { p_qr_token: qrToken });
    if (error || !Array.isArray(data)) return [];
    return data as InspectionPlanInfo[];
  } catch (e) {
    logServerError("inspection_plans_failed", e);
    return [];
  }
}

export interface InspectionStartResult { ok: boolean; code?: string; message?: string; run_token?: string; plan_title?: string; asset_name?: string; staff_name?: string; definition?: unknown; evidence_required?: boolean; expires_at?: string }

/** Staff start an inspection: label + Employee ID + PIN, the same sign-in counters as collecting. The PIN is hashed here with the server-only pepper. */
export async function startInspection(input: { orgId: string; qrToken: string; employeeRef: string; pin: string; planId: string }): Promise<InspectionStartResult> {
  try {
    const { data, error } = await adminClient().rpc("inspection_start", {
      p_qr_token: input.qrToken, p_employee_ref: input.employeeRef,
      p_pin_hash: hashSignIn(serverEnv().PIN_PEPPER, input.orgId, input.employeeRef, input.pin),
      p_source_key: await requestSourceKey(), p_plan_id: input.planId,
    });
    if (error || !data) { logServerError("inspection_start_failed", error); return GENERIC; }
    return data as InspectionStartResult;
  } catch (e) {
    logServerError("inspection_start_threw", e);
    return GENERIC;
  }
}

export interface InspectionFinishResult { ok: boolean; code?: string; message?: string; outcome?: "pass" | "fail"; already?: boolean }

export async function finishInspection(input: { runToken: string; answers: Record<string, unknown>; outcome: "pass" | "fail"; note?: string }): Promise<InspectionFinishResult> {
  try {
    const { data, error } = await adminClient().rpc("inspection_finish", { p_run_token: input.runToken, p_answers: input.answers, p_outcome: input.outcome, p_note: input.note ?? null });
    if (error || !data) { logServerError("inspection_finish_failed", error); return GENERIC; }
    return data as InspectionFinishResult;
  } catch (e) {
    logServerError("inspection_finish_threw", e);
    return GENERIC;
  }
}

export interface TaskInfo { id: string; title: string; starts_at: string; due_at: string; overdue: boolean; claimed: boolean; definition: unknown }
export interface TaskActResult { ok: boolean; code?: string; message?: string; claimed?: boolean; released?: boolean; completed?: boolean; late?: boolean; already?: boolean }
/** Where the person is: a kiosk tablet the server has already checked, or an item's QR label. Exactly one. */
export type TaskPlace = { kioskId: string; qrToken?: undefined } | { qrToken: string; kioskId?: undefined };

/** Before any sign-in: the facility's started tasks (titles, times and forms only). Empty on any error. */
export async function listOpenTasks(place: TaskPlace): Promise<TaskInfo[]> {
  try {
    const { data, error } = await adminClient().rpc("task_list_open", { p_qr_token: place.qrToken ?? null, p_kiosk_id: place.kioskId ?? null });
    const r = data as { ok?: boolean; tasks?: TaskInfo[] } | null;
    if (error || !r?.ok || !Array.isArray(r.tasks)) return [];
    return r.tasks;
  } catch (e) {
    logServerError("task_list_threw", e);
    return [];
  }
}

/** Claim, release or complete a task, signing in with Employee ID + PIN in the same call. The PIN is hashed here with the server-only pepper. */
export async function actOnTask(input: { place: TaskPlace; orgId: string; employeeRef: string; pin: string; occurrenceId: string; action: "claim" | "release" | "complete"; answers?: Record<string, unknown>; note?: string }): Promise<TaskActResult> {
  try {
    const { data, error } = await adminClient().rpc("task_act", {
      p_qr_token: input.place.qrToken ?? null, p_kiosk_id: input.place.kioskId ?? null, p_employee_ref: input.employeeRef,
      p_pin_hash: hashSignIn(serverEnv().PIN_PEPPER, input.orgId, input.employeeRef, input.pin),
      p_source_key: await requestSourceKey(), p_occurrence_id: input.occurrenceId, p_action: input.action, p_answers: input.answers ?? {}, p_note: input.note ?? null,
    });
    if (error || !data) { logServerError("task_act_failed", error); return GENERIC; }
    return data as TaskActResult;
  } catch (e) {
    logServerError("task_act_threw", e);
    return GENERIC;
  }
}
