import type { Metadata } from "next";
import Link from "next/link";
import { StaffScreen } from "@/components/StaffScreen";
import { AssetFlow } from "@/components/AssetFlow";
import { loadFaultCategories } from "@/lib/fault-categories";
import { inspectionPlansForAsset, listOpenTasks } from "@/lib/staff-api";
import { getAssetInfo } from "./actions";
import { passkeyAvailability } from "./passkey-actions";
import { summariseTasks } from "@/lib/task-summary";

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
        </div>
      </StaffScreen>
    );
  }
  const [faultCategories, inspections, openTasks, passkeys] = await Promise.all([
    loadFaultCategories(), inspectionPlansForAsset(token), listOpenTasks({ qrToken: token }), passkeyAvailability(token),
  ]);
  // Only the asset name and facility are shown before a PIN. Never status or holder.
  return (
    <StaffScreen>
      <AssetFlow key={token} token={token} assetName={info.asset_name} facilityName={info.facility_name} timezone={info.timezone ?? "Australia/Melbourne"} badgeSignin={info.badge_signin === true} faultCategories={faultCategories} passkeysEnabled={passkeys.enabled} tasks={summariseTasks(openTasks)} />
      {(openTasks.length > 0 || inspections.length > 0) && (
        <nav className="mx-auto grid max-w-md gap-2 px-4" aria-label="Inspections and tasks">
          {inspections.length > 0 && (
            <Link className="btn btn-secondary min-w-0 justify-between! rounded-xl! text-left" href={`/a/${token}/inspect`}>
              <span>Do an inspection on this item</span>
              {inspections.some((inspection) => inspection.overdue) && (
                <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs text-amber-900">Due now</span>
              )}
            </Link>
          )}
          {openTasks.length > 0 && (
            <Link className="btn btn-secondary rounded-xl!" href={`/a/${token}/tasks`}>Tasks to do ({openTasks.length})</Link>
          )}
        </nav>
      )}
    </StaffScreen>
  );
}
