import { Suspense } from "react";
import Link from "next/link";
import { getJobsContext, getPinStatus } from "@/lib/auth";
import { BrandWordmark } from "@/components/BrandWordmark";
import { JobNotifier } from "@/components/JobNotifier";
import { NotificationBell } from "@/components/NotificationBell";
import { ManageNav } from "@/components/ManageNav";
import { WorkspacePlan } from "@/components/WorkspacePlan";
import { currentUpgradeOptions } from "@/lib/billing/upgrade";
import { buildNav } from "@/lib/manage-nav";
import { logoutAction } from "../auth-actions";
import { switchFacilityAction } from "./actions";

export const dynamic = "force-dynamic";

const LOCKED_LINKS: Record<string, { href: string; label: string }> = {
  recurring_tasks: { href: "/manage/tasks", label: "Tasks" },
  quarantine: { href: "/manage/quarantine", label: "Quarantine" },
  service_calibration: { href: "/manage/maintenance", label: "Inspections" },
  operations_report: { href: "/manage/reports/operations", label: "Operations report" },
  all_facilities_report: { href: "/manage/reports/all-facilities", label: "All facilities report" },
};

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  const { facility, facilities, can } = await getJobsContext();
  const groups = buildNav({ can, facilityCount: facilities.length });
  const upgrade = can("view") ? await currentUpgradeOptions() : null;
  const planTags: Record<string, string> = {};
  if (upgrade && !upgrade.restricted) {
    for (const { key, unlocked_by } of upgrade.locked_features) {
      const link = LOCKED_LINKS[key];
      if (!link) continue;
      planTags[link.href] = unlocked_by.name;
      if (link.href.startsWith("/manage/reports/")) groups.find(({ id }) => id === "records")?.items.push(link);
    }
  }
  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className="brand-masthead no-print">
        <div className="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3">
            <BrandWordmark href="/manage" />
            {facilities.length <= 1 && <span className="min-w-0 wrap-anywhere text-sm font-semibold text-brand-100">{facility.name}</span>}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {facilities.length > 1 && (
              <form action={switchFacilityAction} className="flex min-w-0 max-w-full items-center gap-2">
                <label htmlFor="facilitySwitch" className="text-sm font-medium text-brand-100">Facility</label>
                <select id="facilitySwitch" name="facilityId" defaultValue={facility.id} className="field min-w-0 max-w-64!">
                  {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                <button className="btn btn-secondary shrink-0">Switch</button>
              </form>
            )}
            <Suspense fallback={null}><NotificationBell /></Suspense>
            <form action={logoutAction}><button className="btn btn-secondary min-h-10">Log out</button></form>
          </div>
        </div>
      </header>
      {/* Streams in on its own so a slow lookup never holds up the page */}
      <Suspense fallback={null}><PinLockBanner /></Suspense>
      {!upgrade?.restricted && <Suspense fallback={null}><GrowthBanner /></Suspense>}
      <Suspense fallback={null}><MfaReminder /></Suspense>
      {(can("work_jobs") || can("manage_jobs")) && <JobNotifier />}
      <ManageNav groups={groups} planSummary={upgrade && <WorkspacePlan options={upgrade} />} planTags={planTags}>{children}</ManageNav>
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
