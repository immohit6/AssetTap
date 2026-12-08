"use client";
import { useCallback, useRef, useState } from "react";
import { CredentialEntry } from "@/components/CredentialEntry";
import { focusStaffHeading, StaffConfirmation, StaffFeedback, StaffHeader } from "@/components/StaffPresentation";
import { useIdleReset } from "@/components/useIdle";
import { formatInTimeZone } from "@/lib/time";
import type { StaffActionResult } from "@/lib/staff-api";
import { assetAction } from "@/app/a/[token]/actions";

type Step = "pin" | "choose" | "note" | "done";
const ASSET_STATUS = {
  available: { label: "Available", detail: "Ready to collect.", style: "bg-brand-50 text-brand-900" },
  held_by_you: { label: "With you", detail: "Return this item when you're done.", style: "bg-brand-50 text-brand-900" },
  held_by_other: { label: "Checked out", detail: "Someone else has this item right now.", style: "bg-slate-100 text-slate-800" },
  faulty: { label: "Fault reported", detail: "A manager needs to clear this item before it can be used.", style: "bg-amber-50 text-amber-900" },
  retired: { label: "Retired", detail: "This item is out of service.", style: "bg-slate-100 text-slate-800" },
} as const;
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
  const status = state ? ASSET_STATUS[state] : null;
  const canAct = state === "available" || state === "held_by_you";
  const action = state === "held_by_you" ? "return" : "collect";

  return (
    <div className="mx-auto w-full max-w-md px-4 pt-5 pb-10 sm:px-0 sm:pt-8">
      <StaffHeader facility={facilityName} title={assetName} mode="qr" />

      {step === "pin" && <CredentialEntry onSubmit={submitPin} disabled={busy} error={error} />}

      {step === "choose" && lookup && (
        <section aria-labelledby="asset-options" className="space-y-4 rounded-3xl border border-[#d7e1d9] bg-white p-5 shadow-[0_16px_44px_-32px_#123a33] sm:p-7">
          <h2 id="asset-options" ref={focusStaffHeading} tabIndex={-1} className="break-words text-xl font-bold text-[#123a33]">
            {lookup.staff_name ? `Hi, ${lookup.staff_name}` : "Equipment status"}
          </h2>
          {status && (
            <div className={`rounded-2xl px-4 py-3 ${status.style}`}>
              <p className="flex items-center gap-2 font-bold"><span aria-hidden="true" className="size-2 rounded-full bg-current" />{status.label}</p>
              <p className="mt-0.5 text-sm">{status.detail}</p>
            </div>
          )}
          <StaffFeedback error>{error}</StaffFeedback>
          <div className="space-y-2">
            {canAct && (
              <>
                <button
                  type="button"
                  className="btn btn-primary min-h-14! w-full justify-between! rounded-xl! px-4! text-xl! motion-safe:active:scale-[.99]"
                  disabled={busy}
                  onClick={() => run(action)}
                >
                  <span>{busy ? "Working…" : action === "return" ? "Return item" : "Collect item"}</span>
                  <span aria-hidden="true" className="mr-1 size-2 rotate-45 border-t-2 border-r-2 border-current" />
                </button>
                <button type="button" className="btn btn-secondary w-full rounded-xl!" disabled={busy} onClick={() => { setError(null); setStep("note"); }}>
                  Report a fault
                </button>
              </>
            )}
            <button type="button" className="btn w-full rounded-xl! text-brand-700! hover:bg-brand-50!" disabled={busy} onClick={reset}>
              {canAct ? "Cancel" : "Done"}
            </button>
          </div>
        </section>
      )}

      {step === "note" && (
        <form className="space-y-4 rounded-3xl border border-[#d7e1d9] bg-white p-5 shadow-[0_16px_44px_-32px_#123a33] sm:p-7"
          onSubmit={(event) => { event.preventDefault(); void run("report_fault"); }}>
          <h2 ref={focusStaffHeading} tabIndex={-1} className="text-xl font-bold text-[#123a33]">Report a fault</h2>
          <div>
            <label className="label" htmlFor="note">What is wrong? <span className="font-normal text-slate-600">(optional)</span></label>
            <textarea id="note" className="field rounded-xl! border-[#becfc5]! bg-[#f7f7ef]!" rows={3} maxLength={200} value={note}
              disabled={busy} onChange={(event) => setNote(event.target.value)} />
          </div>
          <StaffFeedback error>{error}</StaffFeedback>
          <button className="btn btn-danger min-h-13! w-full rounded-xl!" disabled={busy}>{busy ? "Sending…" : "Report fault"}</button>
          <button type="button" className="btn btn-secondary w-full rounded-xl!" disabled={busy} onClick={() => setStep("choose")}>Back</button>
        </form>
      )}

      {step === "done" && result && (
        <StaffConfirmation
          action={ACTION_LABEL[result.action ?? "lookup"]}
          asset={result.asset?.name}
          time={result.at ? formatInTimeZone(result.at, result.timezone ?? timezone) : undefined}
          onDone={reset}
        />
      )}
    </div>
  );
}
