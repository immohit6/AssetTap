"use client";
import { GuestNotice } from "@/components/GuestNotice";
import { useCallback, useEffect, useRef, useState } from "react";
import { SetupPin } from "@/components/SetupPin";
import { ShiftPicker, shiftChoiceValue } from "@/components/ShiftPicker";
import { SignInEntry, type Who } from "@/components/SignInEntry";
import { useIdleReset } from "@/components/useIdle";
import { formatInTimeZone, formatTimeOnly } from "@/lib/time";
import type { StaffAction, StaffActionResult } from "@/lib/staff-api";
import { assetAction, setupPinAction } from "@/app/a/[token]/actions";
import { FAULT_SEVERITIES, type FaultCategory } from "@/lib/fault-note";

type Step = "pin" | "setup" | "choose" | "note" | "handover" | "done";
const ACTION_LABEL = {
  collect: "Collected", return: "Returned", report_fault: "Fault reported", lookup: "",
  offer_transfer: "Hand-over offered", accept_transfer: "Handed over to you", decline_transfer: "Hand-over declined", cancel_transfer: "Hand-over cancelled",
} as const;
const ACTION_NOTE: Partial<Record<keyof typeof ACTION_LABEL, string>> = {
  offer_transfer: "It stays yours until your colleague signs in and accepts. The offer ends after 30 minutes.",
  accept_transfer: "This item is now yours. Return it when you are done.",
};

export function AssetFlow({ token, assetName, facilityName, timezone, badgeSignin, faultCategories = [] }: {
  token: string; assetName: string; facilityName: string; timezone: string; badgeSignin?: boolean; faultCategories?: FaultCategory[];
}) {
  const [step, setStep] = useState<Step>("pin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookup, setLookup] = useState<StaffActionResult | null>(null);
  const [result, setResult] = useState<StaffActionResult | null>(null);
  const [note, setNote] = useState("");
  const [category, setCategory] = useState("");
  const [severity, setSeverity] = useState("");
  const [toRef, setToRef] = useState("");
  const [shift, setShift] = useState<{ name: string; double: boolean }>({ name: "", double: false });
  const pinRef = useRef("");      // memory only: never stored, cleared on reset
  const whoRef = useRef<Who | null>(null);      // who signed in (Employee ID or badge) for this sign-in, memory only
  const [setupDone, setSetupDone] = useState(false);
  // One idempotency key per kind of action, reused only to retry that same action after a network error.
  const keys = useRef(new Map<string, string>());
  // Bumped on every reset. A response that arrives for an earlier session is dropped, so the next person
  // never sees a stale success or a stale name.
  const session = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);

  const reset = useCallback(() => {
    session.current += 1;
    pinRef.current = ""; whoRef.current = null; keys.current.clear();
    setStep("pin"); setSetupDone(false); setShift({ name: "", double: false }); setLookup(null); setResult(null); setError(null); setNote(""); setCategory(""); setSeverity(""); setToRef(""); setBusy(false);
  }, []);
  const secondsLeft = useIdleReset(60_000, reset, step !== "pin", 10_000);

  // Keyboard and screen-reader focus follows the step, and does not stay on a button that has disappeared.
  useEffect(() => { if (step !== "pin") heading.current?.focus(); }, [step]);

  async function submitSignIn(who: Who, pin: string) {
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await assetAction({ token, ...who, pin, action: "lookup" });
      if (s !== session.current) return;
      if (!r.ok) { setError(r.message ?? "That didn't work."); return; }
      pinRef.current = pin; whoRef.current = who; setLookup(r); setShift({ name: r.shift_options?.[0]?.name ?? "", double: false }); setStep("choose");
    } catch {
      if (s === session.current) setError("No connection. Check your signal and try again.");
    } finally { if (s === session.current) setBusy(false); }
  }

  async function submitSetup(v: { employeeRef: string; setupCode: string; pin: string }) {
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await setupPinAction({ token, ...v });
      if (s !== session.current) return;
      if (r.ok) setSetupDone(true); else setError(r.message ?? "That didn't work.");
    } catch {
      if (s === session.current) setError("No connection. Check your signal and try again.");
    } finally { if (s === session.current) setBusy(false); }
  }

  async function run(action: StaffAction, colleague?: string) {
    if (busy) return;
    const s = session.current;
    setBusy(true); setError(null);
    // Reused only when the same action is retried, so a double tap or flaky signal never doubles up,
    // while a different action never inherits an earlier key.
    const key = keys.current.get(action) ?? crypto.randomUUID();
    keys.current.set(action, key);
    try {
      const shiftChoice = action === "collect" && shift.name ? shiftChoiceValue(shift.name, shift.double) : undefined;
      const r = await assetAction({ token, ...whoRef.current, pin: pinRef.current, action, idempotencyKey: key, note: note || undefined, faultCategory: action === "report_fault" && category ? category : undefined, faultSeverity: action === "report_fault" && severity ? (severity as "minor" | "major" | "safety") : undefined, toRef: colleague, shiftChoice });
      if (s !== session.current) return;
      keys.current.delete(action);
      if (r.ok) { setResult(r); setStep("done"); pinRef.current = ""; whoRef.current = null; }
      else if (r.code === "rate_limited" || r.code === "invalid_pin" || r.code === "label_invalid") { reset(); setError(r.message ?? "That didn't work."); }
      else { setError(r.message ?? "That didn't work."); setStep(action === "offer_transfer" ? "handover" : "choose"); }
    } catch {
      if (s === session.current) setError("No connection. Tap the button again to retry. It won't be counted twice.");
    } finally { if (s === session.current) setBusy(false); }
  }

  const state = lookup?.state;
  return (
    <div className="mx-auto w-full max-w-md px-4 py-6">
      <header className="mb-6 text-center">
        <p className="text-sm font-medium text-slate-600">{facilityName}</p>
        <h1 className="text-3xl font-extrabold text-brand-900">{assetName}</h1>
      </header>

      {secondsLeft !== null && (
        <p role="status" className="mb-3 rounded-lg bg-amber-100 p-2 text-center text-sm font-medium text-amber-900">
          This screen will clear in {secondsLeft} seconds. Touch it to keep going.
        </p>
      )}

      {step === "pin" && <SignInEntry badgeEnabled={badgeSignin} onSubmit={submitSignIn} onSetup={() => { setError(null); setStep("setup"); }} disabled={busy} error={error} />}

      {step === "setup" && <SetupPin disabled={busy} error={error} done={setupDone} onBack={() => { setSetupDone(false); setError(null); setStep("pin"); }} onSubmit={submitSetup} />}

      {step === "choose" && lookup && (
        <section aria-labelledby="hi" className="space-y-3">
          <h2 id="hi" ref={heading} tabIndex={-1} className="text-center text-xl font-semibold outline-none">Hi {lookup.staff_name}</h2>
          <GuestNotice returnOnly={lookup.return_only} expiresAt={lookup.access_expires_at} timezone={timezone} />
          <p aria-live="assertive" className="min-h-6 text-center font-medium text-red-700">{error ?? ""}</p>
          {state === "available" && !!lookup.shift_options?.length && (
            <ShiftPicker options={lookup.shift_options} timezone={timezone} name={shift.name} double={shift.double} disabled={busy} onChange={(name, double) => setShift({ name, double })} />
          )}
          {state === "available" && <button className="btn btn-primary h-16 w-full text-xl" disabled={busy} onClick={() => run("collect")}>{busy ? "Working…" : "Collect"}</button>}
          {state === "held_by_you" && <button className="btn btn-primary h-16 w-full text-xl" disabled={busy} onClick={() => run("return")}>{busy ? "Working…" : "Return"}</button>}
          {state === "held_by_you" && !lookup.transfer && (
            <button className="btn btn-secondary h-12 w-full" disabled={busy} onClick={() => { setError(null); setToRef(""); setStep("handover"); }}>Hand over to a colleague</button>
          )}
          {state === "held_by_you" && lookup.transfer?.direction === "outgoing" && (
            <div className="card space-y-2 text-center">
              <p>Waiting for <strong>{lookup.transfer.other_name}</strong> to accept. The offer ends at {formatInTimeZone(lookup.transfer.expires_at, timezone)}.</p>
              <button className="btn btn-secondary w-full" disabled={busy} onClick={() => run("cancel_transfer")}>Cancel the hand-over</button>
            </div>
          )}
          {state === "transfer_offered_to_you" && lookup.transfer && (
            <div className="card space-y-3 text-center">
              <p><strong>{lookup.transfer.other_name}</strong> wants to hand this item to you.</p>
              <button className="btn btn-primary h-16 w-full text-xl" disabled={busy} onClick={() => run("accept_transfer")}>{busy ? "Working…" : "Accept it"}</button>
              <button className="btn btn-secondary h-12 w-full" disabled={busy} onClick={() => run("decline_transfer")}>No thanks</button>
            </div>
          )}
          {state === "held_by_other" && <p className="card text-center">Someone else has this item right now.</p>}
          {state === "faulty" && <p className="card text-center">This item is reported faulty. A manager needs to clear it before it can be used.</p>}
          {state === "retired" && <p className="card text-center">This item has been retired.</p>}
          {state === "inspection_due" && <p className="card text-center">This item is overdue for a safety check and can&apos;t be collected until a manager records it. Please tell a manager.</p>}
          {state === "missing" && <p className="card text-center">This item is reported missing. If you have found it, please tell a manager.</p>}
          {(state === "available" || state === "held_by_you") && (
            <button className="btn btn-secondary h-12 w-full" disabled={busy} onClick={() => { setError(null); setStep("note"); }}>Report fault</button>
          )}
          <button className="btn btn-secondary w-full" onClick={reset}>Cancel</button>
        </section>
      )}

      {step === "note" && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run("report_fault"); }}>
          <h2 ref={heading} tabIndex={-1} className="text-center text-xl font-semibold outline-none">Report a fault</h2>
          {faultCategories.length > 0 && (
            <fieldset>
              <legend className="label">What kind of problem? (optional)</legend>
              <div className="grid grid-cols-2 gap-2">
                {faultCategories.map((c) => (
                  <label key={c.key} className={`flex min-h-12 cursor-pointer items-center justify-center rounded border px-2 text-center ${category === c.key ? "border-brand-700 bg-brand-50 font-semibold" : "border-slate-300"}`}>
                    <input type="radio" name="fault-category" className="sr-only" value={c.key} checked={category === c.key} onChange={() => setCategory(c.key)} />
                    {c.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <fieldset>
            <legend className="label">How serious is it? (optional)</legend>
            <div className="grid gap-2">
              {FAULT_SEVERITIES.map((s) => (
                <label key={s.key} className={`flex min-h-12 cursor-pointer items-center rounded border px-3 ${severity === s.key ? (s.key === "safety" ? "border-red-700 bg-red-50 font-semibold" : "border-brand-700 bg-brand-50 font-semibold") : "border-slate-300"}`}>
                  <input type="radio" name="fault-severity" className="sr-only" value={s.key} checked={severity === s.key} onChange={() => setSeverity(s.key)} />
                  {s.label}
                </label>
              ))}
            </div>
            {severity === "safety" && <p className="mt-2 text-sm font-medium text-red-800">Do not use it. Your manager is told straight away. Hand it to a manager.</p>}
          </fieldset>
          <label className="label" htmlFor="note">{faultCategories.length > 0 ? "Anything to add? (optional)" : "What is wrong? (optional)"}</label>
          <textarea id="note" className="field" rows={3} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          <p aria-live="assertive" className="min-h-6 font-medium text-red-700">{error ?? ""}</p>
          <button className="btn btn-danger h-14 w-full text-lg" disabled={busy}>{busy ? "Sending…" : "Report fault"}</button>
          <button type="button" className="btn btn-secondary w-full" onClick={() => setStep("choose")}>Back</button>
        </form>
      )}

      {step === "handover" && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (toRef.trim()) void run("offer_transfer", toRef.trim()); }}>
          <h2 ref={heading} tabIndex={-1} className="text-center text-xl font-semibold outline-none">Hand over to a colleague</h2>
          <p className="text-center text-sm text-slate-600">It stays yours until they sign in with their own PIN and accept.</p>
          <label className="label" htmlFor="to-ref">Their Employee ID</label>
          <input id="to-ref" className="field" required maxLength={60} value={toRef} onChange={(e) => setToRef(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <p aria-live="assertive" className="min-h-6 font-medium text-red-700">{error ?? ""}</p>
          <button className="btn btn-primary h-14 w-full text-lg" disabled={busy || !toRef.trim()}>{busy ? "Sending…" : "Offer it"}</button>
          <button type="button" className="btn btn-secondary w-full" onClick={() => { setError(null); setStep("choose"); }}>Back</button>
        </form>
      )}

      {step === "done" && result && (
        <section role="status" className="card space-y-2 text-center">
          <p className="text-5xl" aria-hidden>✓</p>
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">{ACTION_LABEL[(result.action ?? "lookup") as keyof typeof ACTION_LABEL]}</h2>
          <p className="text-lg">{result.asset?.name}</p>
          {result.action === "collect" && result.due_at && <p className="font-semibold">Please return it by {formatTimeOnly(result.due_at, result.timezone ?? timezone)}.</p>}
          {result.transfer?.other_name && result.action === "offer_transfer" && <p>Offered to <strong>{result.transfer.other_name}</strong>.</p>}
          {ACTION_NOTE[(result.action ?? "lookup") as keyof typeof ACTION_LABEL] && <p className="text-slate-700">{ACTION_NOTE[(result.action ?? "lookup") as keyof typeof ACTION_LABEL]}</p>}
          <p className="text-slate-600">{result.at ? formatInTimeZone(result.at, result.timezone ?? timezone) : ""}</p>
          <button className="btn btn-primary mt-4 w-full" onClick={reset}>Done</button>
        </section>
      )}
    </div>
  );
}
