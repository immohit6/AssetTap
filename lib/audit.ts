import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { zonedDayEndUtc, zonedDayStartUtc } from "@/lib/time";

/** Plain-English names for every administrative action the log can hold. */
export const AUDIT_LABEL: Record<string, string> = {
  staff_created: "Added a staff member", staff_pin_reset: "Reset a PIN", staff_deactivated: "Deactivated a staff member",
  staff_reactivated: "Reactivated a staff member", kiosk_created: "Created a tablet", kiosk_link_reissued: "New tablet setup link",
  kiosk_revoked: "Switched off a tablet", pin_lockout_cleared: "Cleared sign-in attempt counts",
  setup_code_issued: "Created a PIN setup code", staff_unlocked: "Unblocked a staff member", staff_bulk_imported: "Imported staff",
  staff_anonymised: "Removed a person's name and ID", note_redacted: "Removed a note", asset_moved: "Moved an item to another facility", facility_archived: "Archived a facility", job_created: "Created a job", job_assigned: "Assigned a job", job_cancelled: "Cancelled a job", client_created: "Organisation set up by the AssetTap team", facility_rules_changed: "Changed shifts or due times", transfer_forced: "Moved an item to another person", assets_bulk_imported: "Imported equipment", alert_settings_changed: "Changed alert settings", auto_missing_changed: "Changed automatic missing-equipment setting", facility_created: "Added a facility", facility_updated: "Changed a facility", staff_assigned: "Added a person to another facility", maintenance_plan_created: "Added an inspection plan", maintenance_plan_changed: "Paused or resumed an inspection plan",
  badge_registered: "Registered a staff badge", badge_removed: "Switched off a staff badge", badge_signin_changed: "Changed badge sign-in for a facility",
  member_role_changed: "Changed a manager's role", facility_grant_changed: "Changed a manager's facility access",
  guest_registered: "Added a guest staff member", guest_extended: "Extended a guest's access", guest_revoked: "Revoked a guest's access",
  guest_reauthorised: "Authorised a returning guest for a new period", guest_converted: "Made a guest permanent staff",
  guest_equipment_changed: "Changed the equipment a guest may use",
  dock_phone_added: "Registered a phone", dock_phone_changed: "Edited a phone's details", dock_phone_state_changed: "Changed a phone's service state",
  dock_phone_replaced: "Replaced a handset", dock_bay_changed: "Changed a dock bay", dock_created: "Added a dock",
  allocation_changed: "Changed who a phone is for", pool_changed: "Changed a shared phone pool", job_role_changed: "Changed a job role",
  staff_role_changed: "Changed a staff member's job roles", temp_assignment_changed: "Changed a temporary phone assignment",
  reservation_cancelled: "Cancelled a phone reservation", dock_settings_changed: "Changed equipment allocation settings",
  reconciliation_resolved: "Resolved an uncertain dock event",
  dock_controller_registered: "Registered a dock controller", dock_controller_revoked: "Revoked a dock controller",
  telemetry_settings_changed: "Changed hardware report freshness", emergency_custody: "Recorded emergency custody",
  due_extended: "Gave more time to return an item", handover_settings_changed: "Changed shift handover settings", handover_confirmed: "Confirmed a shift handover",
  handover_escalated: "Shift handover escalated to managers", plan_change_requested: "Requested a plan change", plan_changed: "Plan changed",
  asset_hold_placed: "Put an item in quarantine", asset_hold_released: "Approved an item's return to service from quarantine",
  staff_passkeys_revoked: "Switched off a staff member's passkeys",
  upgrade_requested: "Asked the plan owner to upgrade",
  alert_route_changed: "Changed who gets a kind of alert",
  organisation_details_confirmed: "Confirmed the organisation details after payment",
  assets_plan_selection: "Chose which equipment stays active on the plan", asset_plan_return: "Recorded a return of equipment outside the plan", staff_designations_imported: "Imported staff designations",
};

const filterSchema = z.object({
  action: z.string().refine((a) => a in AUDIT_LABEL).optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
});
export type AuditFilters = z.infer<typeof filterSchema>;

export function parseAuditFilters(raw: Record<string, string | string[] | undefined>): AuditFilters {
  return filterSchema.parse(Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
}

export interface AuditRow { id: string; action: string; detail: string | null; actor_email: string | null; created_at: string }

/** Filters by local calendar dates in the facility's time zone, over the append-only admin log (what RLS lets this person see). */
export async function queryAudit(supabase: SupabaseClient, facilityId: string, timezone: string, filters: AuditFilters, limit: number) {
  let q = supabase.from("audit_log").select("id, action, detail, actor_email, created_at").or(`facility_id.eq.${facilityId},facility_id.is.null`).order("created_at", { ascending: false }).limit(limit);
  if (filters.action) q = q.eq("action", filters.action);
  if (filters.from) q = q.gte("created_at", zonedDayStartUtc(filters.from, timezone).toISOString());
  if (filters.to) q = q.lt("created_at", zonedDayEndUtc(filters.to, timezone).toISOString());
  const { data, error } = await q;
  return { rows: (data ?? []) as AuditRow[], error };
}
