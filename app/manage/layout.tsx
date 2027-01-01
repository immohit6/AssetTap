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
  const facilitySwitch = (id: string) => facilities.length > 1 ? (
    <form action={switchFacilityAction} className="flex min-w-0 max-w-full flex-wrap items-end gap-2">
      <div className="min-w-0 flex-[1_1_12rem]">
        <label htmlFor={id} className="mb-1 block text-xs font-semibold text-[#a9bfcc]">Facility</label>
        <select id={id} name="facilityId" defaultValue={facility.id} className="field workspace-select min-w-0">
          {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </div>
      <button className="btn workspace-ghost min-h-11 flex-[1_0_auto]">Switch</button>
    </form>
  ) : (
    <p className="min-w-0 wrap-anywhere"><span className="block text-xs font-semibold text-[#a9bfcc]">Facility</span><span className="text-sm font-semibold text-white">{facility.name}</span></p>
  );
  const logout = (
    <form action={logoutAction}><button className="btn workspace-ghost w-full">Log out</button></form>
  );
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <header className="brand-masthead no-print lg:hidden">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3 sm:px-6">
          <BrandWordmark href="/manage" />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Suspense fallback={null}><NotificationBell /></Suspense>
            <form action={logoutAction}><button className="btn workspace-ghost">Log out</button></form>
          </div>
          <div className="w-full">{facilitySwitch("facilitySwitchMobile")}</div>
        </div>
      </header>
      {(can("work_jobs") || can("manage_jobs")) && <JobNotifier />}
      <ManageNav
        variant="workspace"
        groups={groups}
        planSummary={upgrade && <WorkspacePlan options={upgrade} />}
        planTags={planTags}
        railHeader={<div className="space-y-4 px-1"><BrandWordmark href="/manage" /><div className="px-1">{facilitySwitch("facilitySwitch")}</div></div>}
        railFooter={logout}
        tools={<Suspense fallback={null}><NotificationBell /></Suspense>}
        notices={<>
          {/* Each streams in on its own so a slow lookup never holds up the page */}
          <Suspense fallback={null}><PinLockBanner /></Suspense>
          {!upgrade?.restricted && <Suspense fallback={null}><GrowthBanner /></Suspense>}
          <Suspense fallback={null}><MfaReminder /></Suspense>
        </>}
      >{children}</ManageNav>
    </>
  );
}

async function PinLockBanner() {
  const pin = await getPinStatus();
  if (!pin.alert) return null;
  return (
    <div role="alert" className="no-print mx-auto max-w-[80rem] px-4 pt-4 sm:px-6 xl:px-10">
      <p className="rounded-2xl border-2 border-red-700 bg-red-50 px-4 py-3 font-medium text-red-900">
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
    <div role="status" className="no-print mx-auto max-w-[80rem] px-4 pt-4 sm:px-6 xl:px-10">
      <p className="rounded-2xl border-2 border-amber-600 bg-amber-50 px-4 py-3 font-medium text-amber-900">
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
    <div role="status" className="no-print mx-auto max-w-[80rem] px-4 pt-4 sm:px-6 xl:px-10">
      <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-2xl border border-brand-line bg-white px-4 py-2.5 text-brand-900">
        <span>Protect your account with two-step sign-in. It takes about a minute.</span>
        <Link className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline" href="/manage/account/security">Set it up</Link>
      </p>
    </div>
  );
}
