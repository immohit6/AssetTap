import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ACTIVE_FACILITY_COOKIE, pickFacility } from "@/lib/facility-select";
import { mfaStep } from "@/lib/mfa";
import { getAccount } from "@/lib/account";
import { needsPaymentPage } from "@/lib/billing/ended";

export interface Facility {
  id: string;
  org_id: string;
  name: string;
  timezone: string;
  overdue_hours: number;
  due_rule: "hours" | "end_of_shift";
  grace_minutes: number;
  /** Minutes before a shift starts that staff may already collect for it (0 to 60). */
  early_collect_minutes: number;
  /** When no shift is running: refuse the collection ("block") or use the fixed hours ("fixed_hours"). */
  out_of_shift_policy: "block" | "fixed_hours";
  alerts_enabled: boolean;
  escalate_after_minutes: number;
  auto_missing_days: number | null;
  badge_signin: boolean;
}

/**
 * The logged-in manager, their organisation and facility. Everything is derived server-side from the
 * session and RLS: no organisation or facility id is ever accepted from the browser.
 *
 * Wrapped in React's per-request cache: the layout and the page both call this, and without the cache each
 * call repeated the same round trips to the database. Row level security only returns facilities the user
 * belongs to, so no separate membership lookup is needed (the facility carries its org_id).
 */
const loadContext = cache(async (allowEnded: boolean) => {
  const { supabase, user, state, aal } = await getAccount();
  if (!user) redirect("/login");

  // Two-step sign-in. Someone with an authenticator must enter a code each session (the database also refuses them without it).
  if (mfaStep({ currentLevel: aal?.currentLevel, nextLevel: aal?.nextLevel, required: false }) === "challenge") redirect("/mfa");
  // An authenticator that AssetTap reset must be set up again before anything else.
  if (state?.reenrol_required && !state.has_factor) redirect("/mfa");
  // Platform staff never use the customer area; customers without an organisation finish sign-up; unpaid organisations pay first.
  if (!state?.has_org) redirect(state?.platform_staff_listed ? "/platform/login" : "/onboarding");
  // An organisation that has not paid yet, or whose subscription has ended, can only use the payment page (to start or restart a plan).
  // Data downloads (allowEnded) stay reachable after cancellation so a customer can always take their records with them.
  if (allowEnded ? !state.operational : needsPaymentPage(state)) redirect("/account/payment");
  // A customer who has just paid gives their real organisation and facility names once, before the dashboard opens.
  if (state.details_pending) redirect("/account/details");
  // Optional authenticator: offered once (Set up now / Set up later), then only gentle reminders.
  if (!state.has_factor && !state.mfa_choice_made) redirect("/mfa?intro=1");

  // Every facility this person can see (row level security decides), oldest first; the cookie only picks among them.
  const { data: visible } = await supabase
    .from("facilities")
    .select("id, org_id, name, timezone, overdue_hours, due_rule, grace_minutes, early_collect_minutes, out_of_shift_policy, alerts_enabled, escalate_after_minutes, auto_missing_days, badge_signin")
    .is("archived_at", null)
    .order("created_at")
    .order("id")
    .limit(100)
    .returns<Facility[]>();
  const facilities = visible ?? [];
  const facility = pickFacility(facilities, (await cookies()).get(ACTIVE_FACILITY_COOKIE)?.value);
  if (!facility) redirect("/onboarding");

  // What this person may do here. The interface only hides what would be refused; the database enforces it.
  const { data: perms } = await supabase.rpc("my_permissions", { p_org: facility.org_id, p_facility: facility.id });
  const permissions = new Set<string>(Array.isArray(perms) ? (perms as string[]) : []);
  const can = (permission: string) => permissions.has(permission);

  return { supabase, user, orgId: facility.org_id, facility, facilities, permissions, can, account: state };
});

const loadManagerContext = () => loadContext(false);

/**
 * Context for the Jobs screens (and the shared layout): no redirect. Maintenance technicians and coordinators have no general
 * read access, so everywhere else they are sent to the Jobs screen (getManagerContext below).
 */
export const getJobsContext = loadManagerContext;

export async function getManagerContext() {
  const ctx = await loadManagerContext();
  if (!ctx.can("view") && ctx.can("work_jobs")) redirect("/manage/jobs");
  return ctx;
}

/**
 * Context for data downloads (CSV exports). Same checks as getManagerContext, except that an organisation whose subscription has
 * ended can still download its own records. An organisation that has never paid is still sent to the payment page.
 */
export async function getExportContext() {
  const ctx = await loadContext(true);
  if (!ctx.can("view") && ctx.can("work_jobs")) redirect("/manage/jobs");
  return ctx;
}

export interface PinStatus { failed_15m: number; failed_24h: number; locked: boolean; alert: boolean }

/** Wrong-PIN pressure for the manager's facility. Cached per request so the banner and the Staff page share one call. */
export const getPinStatus = cache(async (): Promise<PinStatus> => {
  const { supabase, facility, can } = await loadManagerContext();
  if (!can("manage_staff")) return { failed_15m: 0, failed_24h: 0, locked: false, alert: false };
  const { data } = await supabase.rpc("facility_pin_status", { p_facility_id: facility.id });
  return (data ?? { failed_15m: 0, failed_24h: 0, locked: false, alert: false }) as PinStatus;
});

/** Friendly message for database errors raised by our manager functions. */
export function friendlyDbError(message: string | undefined): string {
  if (!message) return "Something went wrong. Please try again.";
  if (/Not authorised/i.test(message)) return "You don't have access to that.";
  if (/subscription is not active/i.test(message)) return "Your AssetTap subscription is not active. Please complete your payment to access your account.";
  const known = [
    /not marked faulty/i, /plan allows up to/i, /subscription has ended/i, /last payment has not gone through/i, /organisation is suspended/i, /already retired/i, /sign-ups are paused/i, /not checked out/i, /Retired items cannot/i, /already belong/i, /time zone/i,
  ];
  return known.some((r) => r.test(message)) ? message : "Something went wrong. Please try again.";
}
