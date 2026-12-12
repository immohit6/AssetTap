import { StaffScreen } from "@/components/StaffScreen";
import type { Metadata } from "next";
import Link from "next/link";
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
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <h1 className="text-2xl font-bold">This tablet isn&apos;t set up</h1>
          <p className="mt-3 text-slate-700">{kiosk.message}</p>
        </div>
      </StaffScreen>
    );
  }
  const tasks = await kioskTasksList();
  return (
    <StaffScreen>
      <div className="mx-auto max-w-md px-4 py-8">
        <h1 className="text-2xl font-bold">Tasks</h1>
        <p className="text-slate-700">{kiosk.facility_name}</p>
        <TaskFlow initial={tasks} timezone={kiosk.timezone ?? "Australia/Melbourne"} act={kioskTaskAct} reload={kioskTasksList} />
        <p className="mt-8 text-center"><Link className="underline" href="/kiosk">Back to collect or return</Link></p>
      </div>
    </StaffScreen>
  );
}
