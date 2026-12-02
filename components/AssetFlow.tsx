"use client";
import { useCallback, useRef, useState } from "react";
import { CredentialEntry } from "@/components/CredentialEntry";
import { useIdleReset } from "@/components/useIdle";
import { formatInTimeZone } from "@/lib/time";
import type { StaffActionResult } from "@/lib/staff-api";
import { assetAction } from "@/app/a/[token]/actions";

type Step = "pin" | "choose" | "note" | "done";
const ACTION_LABEL = { collect: "Collected", return: "Returned", report_fault: "Fault reported", lookup: "" } as const;

export function AssetFlow({ token, assetName, facilityName, timezone }: {
  token: string; assetName: string; facilityName: string; timezone: string;
}) {
  const [step, setStep] = useState<Step>("pin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookup, setLookup] = useState<StaffActionResult | null>(null);
  const [result, setResult] = useState<StaffActionResult | null>(null);
  const [note, setNote] = useState("");
  const pinRef = useRef("");      // memory only: never stored, cleared on reset
  const keyRef = useRef<string | null>(null);

  const reset = useCallback(() => {
    pinRef.current = ""; keyRef.current = null;
    setStep("pin"); setLookup(null); setResult(null); setError(null); setNote(""); setBusy(false);
  }, []);
  useIdleReset(60_000, reset, step !== "pin");

  async function submitPin(pin: string) {
    setBusy(true); setError(null);
    try {
      const r = await assetAction({ token, pin, action: "lookup" });
      if (!r.ok) { setError(r.message ?? "That didn't work."); return; }
      pinRef.current = pin; setLookup(r); setStep("choose");
    } catch {
      setError("No connection. Check your signal and try again.");
    } finally { setBusy(false); }
  }

  async function run(action: "collect" | "return" | "report_fault") {
    setBusy(true); setError(null);
    keyRef.current ??= crypto.randomUUID();   // reused on retries so a double tap or flaky signal never doubles up
    try {
      const r = await assetAction({ token, pin: pinRef.current, action, idempotencyKey: keyRef.current, note: note || undefined });
      keyRef.current = null;
      if (r.ok) { setResult(r); setStep("done"); pinRef.current = ""; }
      else if (r.code === "rate_limited" || r.code === "invalid_pin" || r.code === "label_invalid") { reset(); setError(r.message ?? "That didn't work."); }
      else { setError(r.message ?? "That didn't work."); setStep("choose"); }
    } catch {
      setError("No connection. Tap the button again to retry. It won't be counted twice.");
    } finally { setBusy(false); }
  }

  const state = lookup?.state;
  return (
    <div className="mx-auto w-full max-w-md px-4 py-6">
      <header className="mb-6 text-center">
        <p className="text-sm font-medium text-slate-600">{facilityName}</p>
        <h1 className="text-3xl font-extrabold text-brand-900">{assetName}</h1>
      </header>

      {step === "pin" && <CredentialEntry onSubmit={submitPin} disabled={busy} error={error} />}

      {step === "choose" && lookup && (
        <section aria-labelledby="hi" className="space-y-3">
          <h2 id="hi" className="text-center text-xl font-semibold">Hi {lookup.staff_name}</h2>
          <p aria-live="assertive" className="min-h-6 text-center font-medium text-red-700">{error ?? ""}</p>
          {state === "available" && <button className="btn btn-primary h-16 w-full text-xl" disabled={busy} onClick={() => run("collect")}>{busy ? "Working…" : "Collect"}</button>}
          {state === "held_by_you" && <button className="btn btn-primary h-16 w-full text-xl" disabled={busy} onClick={() => run("return")}>{busy ? "Working…" : "Return"}</button>}
          {state === "held_by_other" && <p className="card text-center">Someone else has this item right now.</p>}
          {state === "faulty" && <p className="card text-center">This item is reported faulty. A manager needs to clear it before it can be used.</p>}
          {state === "retired" && <p className="card text-center">This item has been retired.</p>}
          {(state === "available" || state === "held_by_you") && (
            <button className="btn btn-secondary h-12 w-full" disabled={busy} onClick={() => { setError(null); setStep("note"); }}>Report fault</button>
          )}
          <button className="btn btn-secondary w-full" onClick={reset}>Cancel</button>
        </section>
      )}

      {step === "note" && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run("report_fault"); }}>
          <h2 className="text-center text-xl font-semibold">Report a fault</h2>
          <label className="label" htmlFor="note">What is wrong? (optional)</label>
          <textarea id="note" className="field" rows={3} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          <p aria-live="assertive" className="min-h-6 font-medium text-red-700">{error ?? ""}</p>
          <button className="btn btn-danger h-14 w-full text-lg" disabled={busy}>{busy ? "Sending…" : "Report fault"}</button>
          <button type="button" className="btn btn-secondary w-full" onClick={() => setStep("choose")}>Back</button>
        </form>
      )}

      {step === "done" && result && (
        <section role="status" className="card space-y-2 text-center">
          <p className="text-5xl" aria-hidden>✓</p>
          <h2 className="text-2xl font-bold">{ACTION_LABEL[result.action ?? "lookup"]}</h2>
          <p className="text-lg">{result.asset?.name}</p>
          <p className="text-slate-600">{result.at ? formatInTimeZone(result.at, result.timezone ?? timezone) : ""}</p>
          <button className="btn btn-primary mt-4 w-full" onClick={reset}>Done</button>
        </section>
      )}
    </div>
  );
}
