import { StaffScreen } from "@/components/StaffScreen";
import { StaffBackLink, StaffHeading, StaffMessage } from "@/components/StaffPresentation";
import type { Metadata } from "next";
import { TaskFlow } from "@/components/TaskFlow";
import { currentKiosk } from "../actions";
import { kioskTaskAct, kioskTasksList } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tasks", robots: { index: false, follow: false } };

export default async function KioskTasksPage() {
  const kiosk = await currentKiosk().catch(() => ({ ok: false as const, message: "Something went wrong. Please try again." }));
  if (!kiosk.ok || !kiosk.facility_name) {
    return (
      <StaffScreen>
        <StaffMessage title="This tablet isn't set up" icon="tablet"><p>{kiosk.message}</p></StaffMessage>
      </StaffScreen>
    );
  }
  const tasks = await kioskTasksList();
  return (
    <StaffScreen>
      <div className="mx-auto max-w-md px-4 py-8">
        <StaffHeading facility={kiosk.facility_name ?? ""} title="Tasks" icon="tasks" tablet />
        <TaskFlow initial={tasks} timezone={kiosk.timezone ?? "Australia/Melbourne"} act={kioskTaskAct} reload={kioskTasksList} />
        <StaffBackLink href="/kiosk">Back to collect or return</StaffBackLink>
      </div>
    </StaffScreen>
  );
}
