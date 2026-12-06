"use client";
import Link from "next/link";
import { useActionState } from "react";
import { applyRolesAction, previewRolesAction, type RoleImportState } from "@/app/manage/staff/import/roles/actions";
import { Alert } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";

const IDLE: RoleImportState = { stage: "idle" };
const STATUS_LABEL: Record<string, string> = {
  new: "Not registered yet. Add the person first, then import again.", existing_no_role: "Will get this designation", unchanged: "Already has this designation",
  conflict_existing_role: "Has a different designation: not changed", duplicate_in_file: "Appears twice in the file", error: "Needs fixing",
  use_guest_registration: "Agency, temporary or new starter: register as a guest",
};
const statusLabel = (s: string) => STATUS_LABEL[s] ?? s;


export function RoleImport() {
  const [preview, previewAction] = useActionState(previewRolesAction, IDLE);
  const [done, applyAction] = useActionState(applyRolesAction, IDLE);

  if (done.stage === "done") {
    return (
      <section aria-labelledby="done" className="card space-y-2">
        <h2 id="done" className="text-lg font-semibold">Roles saved</h2>
        <p role="status" className="font-medium text-emerald-800">{done.set.length} {done.set.length === 1 ? "person" : "people"} checked and saved.</p>
        {done.createFirst.length > 0 && <Alert tone="warning" title="Not registered yet">{done.createFirst.join(", ")}. Add these people first (Staff → Import staff), then import their roles.</Alert>}
        {done.notChanged.length > 0 && <Alert tone="info" title="Left as they were">{done.notChanged.map((n) => `${n.employee_ref} (${statusLabel(n.status)})`).join("; ")}</Alert>}
        <p><Link className="underline" href="/manage/equipment">Back to equipment allocation</Link></p>
      </section>
    );
  }
  return (
    <div className="space-y-6">
      {done.stage === "idle" && done.error && <Alert tone="danger">{done.error}</Alert>}
      <form action={previewAction} className="card space-y-3">
        <div>
          <label htmlFor="rfile" className="label">Spreadsheet (.xlsx or .csv)</label>
          <input id="rfile" name="file" type="file" required accept=".xlsx,.csv,.tsv,.txt" className="field file:mr-3 file:rounded file:border-0 file:bg-brand-100 file:px-3 file:py-1" />
        </div>
        {preview.stage === "idle" && preview.error && <p role="alert" className="font-medium text-red-700">{preview.error}</p>}
        <SubmitButton pendingText="Checking…">Check the file</SubmitButton>
        <p className="text-sm text-slate-600">Nothing is saved yet. You&apos;ll see what would happen first.</p>
      </form>
      {preview.stage === "preview" && (
        <section aria-labelledby="rpv" className="card space-y-3">
          <h2 id="rpv" className="text-lg font-semibold">Preview: {preview.fileName}</h2>
          {preview.fileIssues.map((m, i) => <Alert key={i} tone="warning">{m}</Alert>)}
          <p><strong>{preview.ok}</strong> can be saved. <strong>{preview.needsAttention}</strong> need attention and will not be changed.</p>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[26rem] text-left text-sm">
              <caption className="sr-only">What would happen to each person</caption>
              <thead className="bg-slate-100"><tr><th scope="col" className="p-2">Employee ID</th><th scope="col" className="p-2">Result</th><th scope="col" className="p-2">Notes</th></tr></thead>
              <tbody className="divide-y divide-slate-200">
                {preview.result.slice(0, 200).map((r, i) => (
                  <tr key={i}><td className="p-2 font-mono">{r.employee_ref ?? "(missing)"}</td><td className="p-2">{statusLabel(r.status)}</td><td className="p-2">{r.issues.join(". ")}{r.current_roles ? ` Current: ${r.current_roles}.` : ""}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.result.length > 200 && <p className="text-sm text-slate-600">Showing the first 200 of {preview.result.length}.</p>}
          <form action={applyAction} className="space-y-2">
            <input type="hidden" name="rows" value={JSON.stringify(preview.rows)} />
            <p className="text-sm text-slate-700">Saving only <em>adds</em> a designation for people who have none. It never replaces someone&apos;s existing designation, and every change is recorded with your name.</p>
            <SubmitButton pendingText="Saving…">Save roles</SubmitButton>
          </form>
        </section>
      )}
    </div>
  );
}
