"use client";
import { useActionState, useState } from "react";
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
      {done.stage === "idle" && done.error && <p role="alert" className="rounded-lg bg-red-50 p-3 font-medium text-red-800">{done.error}</p>}
      <form action={previewAction} className="card space-y-3">
        <div>
          <label htmlFor="file" className="label">Spreadsheet (.xlsx or .csv)</label>
          <input id="file" name="file" type="file" required accept=".xlsx,.csv,.tsv,.txt" className="field file:mr-3 file:rounded file:border-0 file:bg-brand-100 file:px-3 file:py-1" />
        </div>
        <fieldset className="space-y-2">
          <legend className="label">How will these people sign in?</legend>
          <label className="flex items-start gap-2"><input type="radio" name="mode" value="employee_id" defaultChecked className="mt-1.5 h-4 w-4" />
            <span><strong>With their Employee ID</strong> (easy to remember). No PIN to hand out. IDs must be at least 4 characters.</span></label>
          <label className="flex items-start gap-2"><input type="radio" name="mode" value="random_pin" className="mt-1.5 h-4 w-4" />
            <span><strong>With a random 6-digit PIN</strong> (harder to guess). You&apos;ll get a one-time PIN sheet to hand out.</span></label>
        </fieldset>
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
                <p key={k} role="status" className="rounded-lg border border-amber-500 bg-amber-50 p-3 text-sm text-amber-900"><strong>Check your IDs:</strong> {w}</p>
              ))}
              <p><strong>{preview.newCount}</strong> {preview.newCount === 1 ? "person" : "people"} will be added.{preview.rows.length - preview.newCount > 0 && <> <strong>{preview.rows.length - preview.newCount}</strong> already {preview.rows.length - preview.newCount === 1 ? "exists" : "exist"} (same Employee ID) and will be left as they are.</>}</p>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[22rem] text-left text-sm">
                  <caption className="sr-only">People in the file</caption>
                  <thead className="bg-slate-100"><tr><th scope="col" className="p-2">Employee ID</th><th scope="col" className="p-2">Name</th><th scope="col" className="p-2">Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-200">
                    {preview.rows.slice(0, PREVIEW_ROWS).map((r) => (
                      <tr key={r.employeeId}><td className="p-2 font-mono">{r.employeeId}</td><td className="p-2">{r.name}</td><td className="p-2">{r.exists ? "Already added: skipped" : "Will be added"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.rows.length > PREVIEW_ROWS && <p className="text-sm text-slate-600">Showing the first {PREVIEW_ROWS} of {preview.rows.length}.</p>}
              {preview.mode === "employee_id" && preview.newCount > 0 && (
                <p className="rounded-lg border border-amber-500 bg-amber-50 p-3 text-sm text-amber-900">
                  <strong>Please note:</strong> Employee IDs aren&apos;t secret (they&apos;re on badges and rosters). Anyone who knows a colleague&apos;s ID can act as them, and the history will show that colleague&apos;s name. Choose random PINs instead if that worries you.
                </p>
              )}
              {preview.newCount > 0 && (
                <form action={commitAction} className="space-y-2">
                  <input type="hidden" name="mode" value={preview.mode} />
                  <input type="hidden" name="rows" value={JSON.stringify(preview.rows.map(({ employeeId, name }) => ({ employeeId, name })))} />
                  <SubmitButton pendingText="Creating…">{preview.mode === "employee_id" ? `Add ${preview.newCount} ${preview.newCount === 1 ? "person" : "people"}` : `Add ${preview.newCount} ${preview.newCount === 1 ? "person" : "people"} and create PINs`}</SubmitButton>
                  <p className="text-sm text-slate-600">{preview.mode === "employee_id" ? "They'll sign in by typing their Employee ID." : "Each person gets a random 6-digit PIN. You'll see all PINs once on the next screen."}</p>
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
  const withPins = state.mode === "random_pin";
  const download = () => {
    const csv = toCsv(["Employee ID", "Name", "PIN"], state.created.map((c) => [c.employeeId, c.name, c.pin]));
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = "assettap-pin-sheet.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const n = state.created.length;
  return (
    <div className="space-y-4">
      {withPins ? (
        <div role="alert" className="rounded-lg border-2 border-amber-500 bg-amber-50 p-4">
          <p className="font-bold text-amber-900">These PINs are shown only once.</p>
          <p className="text-amber-900">They can&apos;t be looked up later (only reset one by one). Download or print the sheet now, hand each person their own PIN privately, then delete the file. Don&apos;t email it or leave it on a shared computer.</p>
        </div>
      ) : (
        <div role="status" className="rounded-lg border-2 border-emerald-600 bg-emerald-50 p-4">
          <p className="font-bold text-emerald-900">Done. Tell your staff to type their Employee ID.</p>
          <p className="text-emerald-900">On a QR label or the shared tablet, they enter their own Employee ID (capital letters don&apos;t matter). If an ID is ever shared or leaked, use <strong>Reset PIN</strong> on the Staff page to switch that person to a random PIN.</p>
        </div>
      )}
      {state.error && <p role="alert" className="rounded-lg bg-red-50 p-3 font-medium text-red-800">{state.error}</p>}
      <p className="font-medium">
        {n} {n === 1 ? "person" : "people"} added.
        {state.skipped.length > 0 && ` ${state.skipped.length} skipped because they already existed.`}
        {state.conflicts.length > 0 && ` ${state.conflicts.length} could not be added because their Employee ID is already someone else's sign-in (${state.conflicts.slice(0, 5).map((c) => c.employeeId).join(", ")}${state.conflicts.length > 5 ? ", …" : ""}). Import those with random PINs instead.`}
        {state.failed.length > 0 && ` ${state.failed.length} could not be added: upload the file again to retry them.`}
      </p>
      <div className="no-print flex flex-wrap gap-2">
        {withPins && <button type="button" className="btn btn-primary" onClick={download} disabled={n === 0}>Download PIN sheet (CSV)</button>}
        {withPins && <button type="button" className="btn btn-secondary" onClick={() => window.print()} disabled={n === 0}>Print</button>}
        {withPins && <button type="button" className="btn btn-secondary" onClick={onClear}>I&apos;ve saved the PINs: clear this screen</button>}
        <Link className="btn btn-primary" href="/manage/staff">{withPins ? "Back to staff" : "See the staff list"}</Link>
      </div>
      {withPins && n > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[22rem] text-left">
            <caption className="sr-only">New PINs</caption>
            <thead className="bg-slate-100 text-sm"><tr><th scope="col" className="p-3">Employee ID</th><th scope="col" className="p-3">Name</th><th scope="col" className="p-3">PIN</th></tr></thead>
            <tbody className="divide-y divide-slate-200">
              {state.created.map((c) => <tr key={c.employeeId}><td className="p-3 font-mono">{c.employeeId}</td><td className="p-3">{c.name}</td><td className="p-3 font-mono text-xl font-bold tracking-widest">{c.pin}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
