import { StaffScreen } from "@/components/StaffScreen";
import type { Metadata } from "next";
import Link from "next/link";
import { TaskFlow } from "@/components/TaskFlow";
import { listOpenTasks } from "@/lib/staff-api";
import { getAssetInfo } from "../actions";
import { labelTaskAct, labelTasksList } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tasks", robots: { index: false, follow: false } };

/** Tasks for the facility, opened from any item's QR label: opening the label tells us which facility the task list is for. It is not proof that the person is on site (a label can be photographed). */
export default async function LabelTasksPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await getAssetInfo(token).catch(() => ({ ok: false as const, message: "Something went wrong. Please try again." }));
  if (!info.ok || !info.asset_name) {
    return (
      <StaffScreen>
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <h1 className="text-2xl font-bold">Label not valid</h1>
          <p className="mt-3 text-slate-700">{info.message}</p>
        </div>
      </StaffScreen>
    );
  }
  const tasks = await listOpenTasks({ qrToken: token });
  return (
    <StaffScreen>
      <div className="mx-auto max-w-md px-4 py-8">
        <h1 className="text-2xl font-bold">Tasks</h1>
        <p className="text-slate-700">{info.facility_name}</p>
        <TaskFlow initial={tasks} timezone={(info as { timezone?: string }).timezone ?? "Australia/Melbourne"} act={labelTaskAct.bind(null, token)} reload={labelTasksList.bind(null, token)} />
        <p className="mt-8 text-center"><Link className="underline" href={`/a/${token}`}>Back to collect or return</Link></p>
      </div>
    </StaffScreen>
  );
}
