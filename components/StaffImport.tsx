"use client";
import { useActionState, useState } from "react";
import { Alert } from "@/components/ui";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { toCsv } from "@/lib/csv";
import type { ImportState } from "@/lib/import-state";
import { commitImportAction, previewImportAction } from "@/app/manage/staff/import/actions";

const IDLE: ImportState = { stage: "idle" };
const PREVIEW_ROWS = 50;

/**
 * The wrapper's `key` changes when someone clears the PIN screen, which throws away every piece of state in the
 * inner component (the previous batch's PINs and names, and the old preview), so nothing can reappear later.
 */
export function StaffImport() {
  const [round, setRound] = useState(0);
  return <StaffImportInner key={round} onClear={() => setRound((n) => n + 1)} />;
}

function StaffImportInner({ onClear }: { onClear: () => void }) {
  const [preview, previewAction] = useActionState(previewImportAction, IDLE);
  const [done, commitAction] = useActionState(commitImportAction, IDLE);

  if (done.stage === "done") return <Done state={done} onClear={onClear} />;

  return (
    <div className="space-y-6">
      {done.stage === "idle" && done.error && <Alert tone="danger">{done.error}</Alert>}
      <form action={previewAction} className="card space-y-3">
        <div>
          <label htmlFor="file" className="label">Spreadsheet (.xlsx or .csv)</label>
          <input id="file" name="file" type="file" required accept=".xlsx,.csv,.tsv,.txt" className="field file:mr-3 file:rounded file:border-0 file:bg-brand-100 file:px-3 file:py-1" />
        </div>
        {preview.stage === "idle" && preview.error && <p role="alert" className="font-medium text-red-700">{preview.error}</p>}
        <SubmitButton pendingText="Checking…">Check the file</SubmitButton>
        <p className="text-sm text-slate-600">Nothing is saved yet. You&apos;ll see a preview first.</p>
      </form>

      {preview.stage === "preview" && (
        <section aria-labelledby="pv" className="card space-y-3">
          <h2 id="pv" className="text-lg font-semibold">Preview: {preview.fileName}</h2>
          {preview.issueCount > 0 ? (
            <>
              <p role="alert" className="font-medium text-red-800">
                {preview.issueCount} {preview.issueCount === 1 ? "problem needs" : "problems need"} fixing before anything can be imported. Nothing has been saved.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-slate-800">{preview.issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>
              {preview.issueCount > preview.issues.length && <p className="text-sm text-slate-600">…and {preview.issueCount - preview.issues.length} more. Fix these and upload again.</p>}
            </>
          ) : (
            <>
              {preview.warnings.map((w, k) => (
                <Alert key={k} tone="warning" title="Check your IDs">{w}</Alert>
              ))}
              <p><strong>{preview.newCount}</strong> {preview.newCount === 1 ? "person" : "people"} will be added.{preview.rows.length - preview.newCount > 0 && <> <strong>{preview.rows.length - preview.newCount}</strong> already {preview.rows.length - preview.newCount === 1 ? "exists" : "exist"} (same Employee ID) and will be left as they are.</>}</p>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[22rem] text-left text-sm">
                  <caption className="sr-only">People in the file</caption>
                  <thead className="bg-slate-100"><tr><th scope="col" className="p-2">Employee ID</th><th scope="col" className="p-2">Name</th>{preview.rows.some((r) => r.designation) && <th scope="col" className="p-2">Designation</th>}<th scope="col" className="p-2">Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-200">
                    {preview.rows.slice(0, PREVIEW_ROWS).map((r) => (
                      <tr key={r.employeeId}><td className="p-2 font-mono">{r.employeeId}</td><td className="p-2">{r.name}</td>{preview.rows.some((x) => x.designation) && <td className="p-2">{r.designation ?? ""}</td>}<td className="p-2">{r.exists ? "Already added: skipped" : "Will be added"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.rows.length > PREVIEW_ROWS && <p className="text-sm text-slate-600">Showing the first {PREVIEW_ROWS} of {preview.rows.length}.</p>}
              {preview.newCount > 0 && (
                <form action={commitAction} className="space-y-2">
                  <input type="hidden" name="rows" value={JSON.stringify(preview.rows.map(({ employeeId, name, designation }) => ({ employeeId, name, designation })))} />
                  <SubmitButton pendingText="Creating…">{`Add ${preview.newCount} ${preview.newCount === 1 ? "person" : "people"} and create setup codes`}</SubmitButton>
                  <p className="text-sm text-slate-600">Each person gets a one-time setup code and chooses their own PIN. You&apos;ll see all the codes once on the next screen.</p>
                </form>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}

function Done({ state, onClear }: { state: Extract<ImportState, { stage: "done" }>; onClear: () => void }) {
  const download = () => {
    const csv = toCsv(["Employee ID", "Name", "Setup code"], state.created.map((c) => [c.employeeId, c.name, c.code]));
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = "assettap-setup-codes.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const n = state.created.length;
  return (
    <div className="space-y-4">
      <Alert tone="warning" title="These setup codes are shown only once.">
        They can&apos;t be looked up later (only replaced one by one). Download or print the sheet now and hand each person their own code privately. Each code works once and expires in 7 days; the person then chooses their own PIN. Don&apos;t email the sheet or leave it on a shared computer.
      </Alert>
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <p className="font-medium">
        {n} {n === 1 ? "person" : "people"} added.
        {state.skipped.length > 0 && ` ${state.skipped.length} skipped because that Employee ID already exists.`}
        {state.failed.length > 0 && ` ${state.failed.length} could not be added: upload the file again to retry them.`}
      </p>
      {state.designations && <DesignationSummary d={state.designations} />}
      <div className="no-print flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={download} disabled={n === 0}>Download setup codes (CSV)</button>
        <button type="button" className="btn btn-secondary" onClick={() => window.print()} disabled={n === 0}>Print</button>
        <button type="button" className="btn btn-secondary" onClick={onClear}>I&apos;ve saved the codes: clear this screen</button>
        <Link className="btn btn-primary" href="/manage/staff">Back to staff</Link>
      </div>
      {n > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[22rem] text-left">
            <caption className="sr-only">New setup codes</caption>
            <thead className="bg-slate-100 text-sm"><tr><th scope="col" className="p-3">Employee ID</th><th scope="col" className="p-3">Name</th><th scope="col" className="p-3">Setup code</th></tr></thead>
            <tbody className="divide-y divide-slate-200">
              {state.created.map((c) => <tr key={c.employeeId}><td className="p-3 font-mono">{c.employeeId}</td><td className="p-3">{c.name}</td><td className="p-3 font-mono text-xl font-bold tracking-widest">{c.code}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const DESIGNATION_STATUS: Record<string, string> = {
  conflict_existing_role: "already has a different designation (change it on the Equipment allocation page)",
  error: "designation not recognised",
  use_guest_registration: "is an agency or temporary worker (set their role on the Guests page)",
  duplicate_in_file: "appears twice in the file",
};

function DesignationSummary({ d }: { d: NonNullable<Extract<ImportState, { stage: "done" }>["designations"]> }) {
  if (d.noPermission) return <Alert tone="info">The file has a Designation column, but your role can&apos;t set designations. Ask an owner or the allocation manager to import the roles file.</Alert>;
  if (d.error) return <Alert tone="danger">{d.error}</Alert>;
  return (
    <Alert tone={d.notChanged.length ? "warning" : "success"} title={`${d.set} designation${d.set === 1 ? "" : "s"} set.`}>
      {d.notChanged.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {d.notChanged.slice(0, 20).map((n) => <li key={n.employee_ref}>{n.employee_ref}: {DESIGNATION_STATUS[n.status] ?? "not changed"}</li>)}
        </ul>
      )}
      Phone allocation uses these: PCAs can take any phone from a PCA pool; RNs, ENs and Team Leaders use the phones allocated to them.
    </Alert>
  );
}
