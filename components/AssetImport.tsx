"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert } from "@/components/ui";
import { commitAssetImportAction, previewAssetImportAction, type AssetImportState } from "@/app/manage/assets/import/actions";

const IDLE: AssetImportState = { stage: "idle" };
const PREVIEW_ROWS = 50;

/** The key changes after a successful import, which throws away the old preview so it can never reappear. */
export function AssetImport() {
  const [round, setRound] = useState(0);
  return <AssetImportInner key={round} onAgain={() => setRound((n) => n + 1)} />;
}

function AssetImportInner({ onAgain }: { onAgain: () => void }) {
  const [preview, previewAction] = useActionState(previewAssetImportAction, IDLE);
  const [done, commitAction] = useActionState(commitAssetImportAction, IDLE);

  if (done.stage === "done") {
    return (
      <div className="space-y-4">
        <Alert tone="success" title="Done">
          {done.created} {done.created === 1 ? "item" : "items"} added{done.skipped > 0 ? `, ${done.skipped} skipped because they already existed` : ""}.
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Link className="btn btn-primary" href="/manage/labels?all=1">Print QR labels</Link>
          <Link className="btn btn-secondary" href="/manage/assets">See the equipment list</Link>
          <button type="button" className="btn btn-secondary" onClick={onAgain}>Import another file</button>
        </div>
      </div>
    );
  }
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
              <Alert tone="danger">{preview.issueCount} {preview.issueCount === 1 ? "problem needs" : "problems need"} fixing before anything can be imported. Nothing has been saved.</Alert>
              <ul className="list-disc space-y-1 pl-5 text-slate-800">{preview.issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>
              {preview.issueCount > preview.issues.length && <p className="text-sm text-slate-600">…and {preview.issueCount - preview.issues.length} more. Fix these and upload again.</p>}
            </>
          ) : (
            <>
              <p><strong>{preview.newCount}</strong> {preview.newCount === 1 ? "item" : "items"} will be added.{preview.rows.length - preview.newCount > 0 && <> <strong>{preview.rows.length - preview.newCount}</strong> already {preview.rows.length - preview.newCount === 1 ? "exists" : "exist"} (same name and category) and will be left as they are.</>}</p>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[22rem] text-left text-sm">
                  <caption className="sr-only">Items in the file</caption>
                  <thead className="bg-slate-100"><tr><th scope="col" className="p-2">Name</th><th scope="col" className="p-2">Category</th><th scope="col" className="p-2">Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-200">
                    {preview.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
                      <tr key={i}><td className="p-2">{r.name}</td><td className="p-2">{r.category || "–"}</td><td className="p-2">{r.exists ? "Already there: skipped" : "Will be added"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.rows.length > PREVIEW_ROWS && <p className="text-sm text-slate-600">Showing the first {PREVIEW_ROWS} of {preview.rows.length}.</p>}
              {preview.newCount > 0 && (
                <form action={commitAction} className="space-y-2">
                  <input type="hidden" name="rows" value={JSON.stringify(preview.rows.map(({ name, category }) => ({ name, category })))} />
                  <SubmitButton pendingText="Adding…">{`Add ${preview.newCount} ${preview.newCount === 1 ? "item" : "items"}`}</SubmitButton>
                </form>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
