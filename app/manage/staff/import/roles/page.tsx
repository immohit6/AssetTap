import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RoleImport } from "@/components/RoleImport";
import { getManagerContext } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Import roles" };

export default async function RoleImportPage() {
  const { can } = await getManagerContext();
  if (!can("manage_allocation")) redirect("/manage");
  return (
    <>
      <p className="mb-2"><Link className="underline" href="/manage/equipment/hardware">← Dock hardware and who is what</Link></p>
      <h1 className="mb-1 text-2xl font-bold">Import roles from a spreadsheet</h1>
      <div className="mb-6 max-w-2xl space-y-2 text-slate-700">
        <p>Columns: <strong>Employee ID</strong>, <strong>Name</strong>, <strong>Professional designation</strong>, <strong>Employment category</strong>, <strong>Operational role</strong> (optional), <strong>Acting until</strong> (needed if there is an operational role) and <strong>Facility</strong>.</p>
        <ul className="list-disc pl-5 text-sm">
          <li>People must already be registered. This only sets roles.</li>
          <li>Agency, temporary and new-starter staff are registered as guests with an access period, not here.</li>
          <li>Unknown roles, duplicates and missing details are shown before anything is saved, and an existing designation is never overwritten.</li>
          <li>An operational role (for example Team Leader) needs an end date within 90 days.</li>
        </ul>
        <p><a className="underline" href="/manage/staff/import/roles-template">Download the template (CSV)</a></p>
      </div>
      <RoleImport />
    </>
  );
}
