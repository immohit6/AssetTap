import type { Metadata } from "next";
import Link from "next/link";
import { StaffScreen } from "@/components/StaffScreen";
import { AssetFlow } from "@/components/AssetFlow";
import { loadFaultCategories } from "@/lib/fault-categories";
import { inspectionPlansForAsset, listOpenTasks } from "@/lib/staff-api";
import { getAssetInfo } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Collect or return", robots: { index: false, follow: false } };

export default async function AssetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await getAssetInfo(token).catch(() => ({ ok: false as const, message: "Something went wrong. Please try again." }));

  if (!info.ok || !info.asset_name || !info.facility_name) {
    return (
      <StaffScreen>
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <h1 className="text-2xl font-bold">Label not valid</h1>
          <p className="mt-3 text-slate-700">{info.message}</p>
          <p className="mt-6"><Link className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline underline-offset-4" href="/">AssetTap</Link></p>
        </div>
      </StaffScreen>
    );
  }
  const [faultCategories, inspections, openTasks] = await Promise.all([loadFaultCategories(), inspectionPlansForAsset(token), listOpenTasks({ qrToken: token })]);
  // Only the asset name and facility are shown before a PIN. Never status or holder.
  return (
    <StaffScreen>
      <AssetFlow token={token} assetName={info.asset_name} facilityName={info.facility_name} timezone={info.timezone ?? "Australia/Melbourne"} badgeSignin={info.badge_signin === true} faultCategories={faultCategories} />
      {openTasks.length > 0 && (
        <p className="mx-auto max-w-md px-4 text-center"><Link className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline underline-offset-4" href={`/a/${token}/tasks`}>Tasks to do ({openTasks.length})</Link></p>
      )}
      {inspections.length > 0 && (
        <p className="mx-auto max-w-md px-4 text-center"><Link className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline underline-offset-4" href={`/a/${token}/inspect`}>Do an inspection on this item</Link>{inspections.some((i) => i.overdue) ? " (one is due now)" : ""}</p>
      )}
    </StaffScreen>
  );
}
