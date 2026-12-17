import type { Metadata } from "next";
import Link from "next/link";
import { summariseTasks } from "@/lib/task-summary";
import { StaffScreen } from "@/components/StaffScreen";
import { Icon, StaffMessage } from "@/components/StaffPresentation";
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
        <StaffMessage title="This tablet isn't set up" icon="tablet"><p>{kiosk.message}</p></StaffMessage>
      </StaffScreen>
    );
  }
  const openTasks = await kioskTasksList().catch(() => []);
  return (
    <StaffScreen>
      <KioskFlow facilityName={kiosk.facility_name} timezone={kiosk.timezone ?? "Australia/Melbourne"} badgeSignin={kiosk.badge_signin === true} tasks={summariseTasks(openTasks)} />
      {openTasks.length > 0 && (
        <nav className="mx-auto grid max-w-md px-4" aria-label="Tasks">
          <Link className="btn btn-secondary min-h-16! gap-3 rounded-2xl! text-xl! font-bold!" href="/kiosk/tasks"><Icon name="tasks" />Tasks to do ({openTasks.length})</Link>
        </nav>
      )}
    </StaffScreen>
  );
}
