import { Suspense } from "react";
import Link from "next/link";
import { getJobsContext, getPinStatus } from "@/lib/auth";
import { JobNotifier } from "@/components/JobNotifier";
import { NotificationBell } from "@/components/NotificationBell";
import { ManageNav } from "@/components/ManageNav";
import { logoutAction } from "../auth-actions";
import { switchFacilityAction } from "./actions";

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/manage", label: "Live board" },
  { href: "/manage/assets", label: "Assets" },
  { href: "/manage/staff", label: "Staff" },
  { href: "/manage/maintenance", label: "Inspections" },
  { href: "/manage/tasks", label: "Tasks" },
  { href: "/manage/quarantine", label: "Quarantine" },
  { href: "/manage/history", label: "History" },
  { href: "/manage/kiosks", label: "Tablets" },
  { href: "/manage/reports", label: "Reports" },
  { href: "/manage/audit", label: "Admin log" },
  { href: "/manage/settings", label: "Settings" },
];

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  const { facility, facilities, can } = await getJobsContext();
  const jobsOnly = !can("view");
  const extra = [
    ...(facilities.length > 1 ? [{ href: "/manage/overview", label: "All facilities" }] : []),
    ...(can("manage_facilities") || facilities.length > 1 ? [{ href: "/manage/facilities", label: "Facilities" }] : []),
    ...(can("manage_guests") ? [{ href: "/manage/guests", label: "Guests" }] : []),
    ...(can("manage_allocation") ? [{ href: "/manage/equipment", label: "Equipment allocation" }] : []),
    { href: "/manage/templates", label: "Forms and templates" },
    { href: "/manage/readiness", label: "Shift readiness" },
    { href: "/manage/handover", label: "Shift handover" },
    ...(can("manage_members") || can("manage_facility_team") ? [{ href: "/manage/team", label: "Team" }] : []),
    { href: "/manage/welcome", label: "Getting started" },
    { href: "/manage/account/security", label: "Account security" },
    ...(can("manage_billing") ? [{ href: "/manage/billing", label: "Plan" }] : []),
  ];
  const JOBS = { href: "/manage/jobs", label: "Jobs" };
  const nav = jobsOnly
    ? [JOBS, ...(can("manage_jobs") ? [NAV[3]!] : []), { href: "/manage/account/security", label: "Account security" }]
    : [NAV[0]!, JOBS, ...NAV.slice(1, 8), ...extra, NAV[8]!];
  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className="no-print border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <Link href="/manage" className="text-lg font-bold text-brand-700">AssetTap</Link>
            {facilities.length <= 1 && <span className="ml-2 text-sm text-slate-600">{facility.name}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {facilities.length > 1 && (
              <form action={switchFacilityAction} className="flex items-center gap-2">
                <label htmlFor="facilitySwitch" className="text-sm font-medium text-slate-700">Facility</label>
                <select id="facilitySwitch" name="facilityId" defaultValue={facility.id} className="field min-h-10 py-1">
                  {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                <button className="btn btn-secondary min-h-10">Switch</button>
              </form>
            )}
            <Suspense fallback={null}><NotificationBell /></Suspense>
            <form action={logoutAction}><button className="btn btn-secondary min-h-10">Log out</button></form>
          </div>
        </div>
        <ManageNav items={nav} />
      </header>
      {/* Streams in on its own so a slow lookup never holds up the page */}
      <Suspense fallback={null}><PinLockBanner /></Suspense>
      <Suspense fallback={null}><GrowthBanner /></Suspense>
      <Suspense fallback={null}><MfaReminder /></Suspense>
      {(can("work_jobs") || can("manage_jobs")) && <JobNotifier />}
      <main id="main" className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}

async function PinLockBanner() {
  const pin = await getPinStatus();
  if (!pin.alert) return null;
  return (
    <div role="alert" className="no-print border-b-2 border-red-700 bg-red-50">
      <p className="mx-auto max-w-6xl px-4 py-3 font-medium text-red-900">
        There have been many wrong sign-in attempts in the last 15 minutes. Staff can still collect and return; individual people or places that are guessing are blocked automatically.{" "}
        <Link className="underline" href="/manage/staff">Review</Link>
      </p>
    </div>
  );
}

/** Shown to every manager when billing has paused adding new things. Collecting and returning is never affected. */
async function GrowthBanner() {
  const { supabase, orgId, can } = await getJobsContext();
  const { data } = await supabase.rpc("growth_block_reason", { p_org: orgId });
  if (typeof data !== "string" || !data) return null;
  return (
    <div role="status" className="no-print border-b-2 border-amber-600 bg-amber-50">
      <p className="mx-auto max-w-6xl px-4 py-3 font-medium text-amber-900">
        {data}{can("manage_billing") && <>{" "}<Link className="underline" href="/manage/billing">See plan details</Link></>}
      </p>
    </div>
  );
}

/** Gentle reminder for managers who chose "Set up later". Optional for customers, so it never blocks anything. */
async function MfaReminder() {
  const { account } = await getJobsContext();
  if (!account || account.has_factor) return null;
  const snoozed = account.snoozed_until && new Date(account.snoozed_until) > new Date();
  if (snoozed) return null;
  return (
    <div role="status" className="no-print border-b border-brand-200 bg-brand-50">
      <p className="mx-auto max-w-6xl px-4 py-2 text-brand-900">
        Protect your account with two-step sign-in. It takes about a minute.{" "}
        <Link className="font-medium underline" href="/manage/account/security">Set it up</Link>
      </p>
    </div>
  );
}
