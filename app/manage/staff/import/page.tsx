import type { Metadata } from "next";
import { Alert } from "@/components/ui";
import Link from "next/link";
import { StaffImport } from "@/components/StaffImport";
import { getManagerContext } from "@/lib/auth";
import { MAX_IMPORT_ROWS } from "@/lib/staff-import";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Import staff" };

export default async function ImportPage() {
  const { can } = await getManagerContext();
  if (!can("manage_staff")) {
    return (
      <>
        <p className="mb-2"><Link className="underline" href="/manage/staff">← Staff</Link></p>
        <h1 className="mb-2 text-2xl font-bold">Import staff from a spreadsheet</h1>
        <Alert tone="info">Your role can view staff but not add them. Ask an owner or administrator.</Alert>
      </>
    );
  }
  return (
    <>
      <p className="no-print mb-2"><Link className="underline" href="/manage/staff">← Staff</Link></p>
      <h1 className="no-print mb-1 text-2xl font-bold">Import staff from a spreadsheet</h1>
      <div className="no-print mb-6 max-w-2xl space-y-2 text-slate-700">
        <p>Upload an Excel or CSV file with one row per person. The first row must have a column called <strong>Employee ID</strong> and a column called <strong>Name</strong> (or <strong>First name</strong> and <strong>Last name</strong>). Other columns are ignored. Up to {MAX_IMPORT_ROWS} people at a time.</p>
        <ul className="list-disc pl-5 text-sm">
          <li>Each person gets a <strong>one-time setup code</strong> on a sheet you hand out. They enter their Employee ID and the code once, then choose their own 6-digit PIN. Nobody can sign in with just an Employee ID.</li>
          <li>Uploading the same file again is safe: anyone whose Employee ID already exists in your organisation is skipped.</li>
          <li>In Excel, format the Employee ID column as <strong>Text</strong> first so IDs like 00123 keep their leading zeros.</li>
          <li>Employee IDs can use letters, numbers and . _ / # - but no spaces.</li>
          <li>Don&apos;t use files containing anything other than staff names and IDs.</li>
        </ul>
        <p><a className="underline" href="/manage/staff/import/template">Download a template (CSV)</a></p>
      </div>
      <StaffImport />
    </>
  );
}
