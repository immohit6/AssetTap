import type { Metadata } from "next";
import Link from "next/link";
import { StaffScreen } from "@/components/StaffScreen";
import { KioskFlow } from "@/components/KioskFlow";
import { currentKiosk } from "./actions";
import { kioskTasksList } from "./tasks/actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shared tablet", robots: { index: false, follow: false } };

export default async function KioskPage() {
  const kiosk = await currentKiosk().catch(() => ({ ok: false as const, message: "Something went wrong. Please try again." }));
  if (!kiosk.ok || !kiosk.facility_name) {
    return (
      <StaffScreen>
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <h1 className="text-2xl font-bold">This tablet isn&apos;t set up</h1>
          <p className="mt-3 text-slate-700">{kiosk.message}</p>
        </div>
      </StaffScreen>
    );
  }
  const openTasks = await kioskTasksList().catch(() => []);
  return (
    <StaffScreen>
      <KioskFlow facilityName={kiosk.facility_name} timezone={kiosk.timezone ?? "Australia/Melbourne"} badgeSignin={kiosk.badge_signin === true} />
      {openTasks.length > 0 && (
        <nav className="mx-auto grid max-w-md px-4" aria-label="Tasks">
          <Link className="btn btn-secondary rounded-xl!" href="/kiosk/tasks">Tasks to do ({openTasks.length})</Link>
        </nav>
      )}
    </StaffScreen>
  );
}
