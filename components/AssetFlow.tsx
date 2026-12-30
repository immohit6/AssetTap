"use client";
import { NO_SIGNAL_RETRY, withTimeout } from "@/lib/net-timeout";
import { GuestNotice } from "@/components/GuestNotice";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon, StaffActionTile, StaffConfirmation, StaffError, StaffHeading, StaffNotice, StatusPill, staffPanel, staffPrimary, staffQuiet, staffSecondary } from "@/components/StaffPresentation";
import { SetupPin } from "@/components/SetupPin";
import { shouldOfferAnother, TryAnotherPhone } from "@/components/TryAnotherPhone";
import { TaskNotice } from "@/components/TaskNotice";
import { summariseTasks, type TaskCounts } from "@/lib/task-summary";
import { labelTasksList } from "@/app/a/[token]/tasks/actions";
import { ShiftPicker, shiftChoiceValue } from "@/components/ShiftPicker";
import { SignInEntry, type Who } from "@/components/SignInEntry";
import { passkeyPromptMessage, StaffPasskeys } from "@/components/StaffPasskeys";
import { useIdleReset } from "@/components/useIdle";
import { formatInTimeZone } from "@/lib/time";
import { firstName } from "@/lib/first-name";
import type { StaffAction, StaffActionResult } from "@/lib/staff-api";
import { assetAction, setupPinAction } from "@/app/a/[token]/actions";
import { passkeySignInOptionsAction, passkeySignInVerifyAction } from "@/app/a/[token]/passkey-actions";
import { getPasskey, passkeysSupported } from "@/lib/passkey-browser";
import { FAULT_SEVERITIES, type FaultCategory } from "@/lib/fault-note";

type Step = "pin" | "setup" | "choose" | "note" | "handover" | "done";
type SignIn = { type: "pin"; access: Who & { pin: string } }
  | { type: "passkey"; access: { passkeySession: string }; keyId: string; expiresAt: string };
const subscribeToBrowser = () => () => {};
const browserUnavailable = () => false;
const passkeyOfferPreference = "assettap:hide-optional-passkey-offer";
const ACTION_LABEL: Partial<Record<StaffAction, string>> = {
  collect: "Collected", return: "Returned", report_fault: "Fault reported", lookup: "",
  offer_transfer: "Hand-over offered", accept_transfer: "Handed over to you", decline_transfer: "Hand-over declined", cancel_transfer: "Hand-over cancelled",
};
const ACTION_NOTE: Partial<Record<StaffAction, string>> = {
  offer_transfer: "It stays yours until your colleague signs in and accepts. The offer ends after 30 minutes.",
  accept_transfer: "This item is now yours. Return it when you are done.",
};

export function AssetFlow({ token, assetName, facilityName, timezone, badgeSignin, faultCategories = [], passkeysEnabled = false, tasks: initialTasks = null }: {
  tasks?: TaskCounts | null; token: string; assetName: string; facilityName: string; timezone: string; badgeSignin?: boolean; faultCategories?: FaultCategory[]; passkeysEnabled?: boolean;
}) {
  const [step, setStep] = useState<Step>("pin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taskCounts, setTaskCounts] = useState<TaskCounts | null>(initialTasks);
  const [refused, setRefused] = useState(false); // this item was refused for this person: offer a different one
  const [lookup, setLookup] = useState<StaffActionResult | null>(null);
  const [result, setResult] = useState<StaffActionResult | null>(null);
  const [note, setNote] = useState("");
  const [category, setCategory] = useState("");
  const [severity, setSeverity] = useState("");
  const [toRef, setToRef] = useState("");
  const [shift, setShift] = useState<{ name: string; double: boolean }>({ name: "", double: false });
  const [signIn, setSignIn] = useState<SignIn | null>(null); // Memory only, cleared on reset or completion.
  const [passkeysHidden, setPasskeysHidden] = useState(false);
  const [passkeyMessage, setPasskeyMessage] = useState("");
  const [passkeyError, setPasskeyError] = useState("");
  const [checkingPasskey, setCheckingPasskey] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [offerPasskey, setOfferPasskey] = useState(false);
  const hideOffer = useRef(false);
  const resume = useRef<{ step: Step; keyId: string } | null>(null);
  const passkeySupport = useSyncExternalStore(subscribeToBrowser, passkeysSupported, browserUnavailable);
  const showPasskeys = passkeysEnabled && passkeySupport && !passkeysHidden;
  const [setupDone, setSetupDone] = useState(false);
  // One idempotency key per kind of action, reused only to retry that same action after a network error.
  const keys = useRef(new Map<string, string>());
  // Bumped on every reset. A response that arrives for an earlier session is dropped, so the next person
  // never sees a stale success or a stale name.
  const session = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const endedHeading = useRef<HTMLHeadingElement>(null);

  const reset = useCallback(() => {
    session.current += 1;
    resume.current = null; keys.current.clear(); setSignIn(null);
    setStep("pin"); setSetupDone(false); setShift({ name: "", double: false }); setLookup(null); setResult(null); setError(null); setRefused(false); setNote(""); setCategory(""); setSeverity(""); setToRef(""); setBusy(false);
    setSessionEnded(false); setOfferPasskey(false); setCheckingPasskey(false); setPasskeyMessage(""); setPasskeyError("");
  }, []);
  const secondsLeft = useIdleReset(60_000, reset, step !== "pin" && signIn?.type !== "passkey", 10_000);

  const expirePasskey = useCallback(() => {
    if (signIn?.type === "passkey") resume.current = { step, keyId: signIn.keyId };
    session.current += 1;
    setSignIn(null); setLookup(null); setError(null); setBusy(false); setCheckingPasskey(false);
    setSessionEnded(true); setPasskeyMessage(""); setPasskeyError(""); setStep("pin");
  }, [signIn, step]);

  useEffect(() => {
    if (signIn?.type !== "passkey" || busy) return;
    const timer = setTimeout(expirePasskey, Math.max(0, Date.parse(signIn.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [busy, expirePasskey, signIn]);

  // Keyboard and screen-reader focus follows the step, and does not stay on a button that has disappeared.
  useEffect(() => { if (step !== "pin") heading.current?.focus(); }, [step]);
  useEffect(() => { if (sessionEnded && step === "pin") endedHeading.current?.focus(); }, [sessionEnded, step]);

  function dismissPasskeyOffer() {
    hideOffer.current = true;
    setOfferPasskey(false);
    try { localStorage.setItem(passkeyOfferPreference, "1"); } catch { /* The preference still applies until this page closes. */ }
  }

  function finishSignIn(auth: SignIn, response: StaffActionResult) {
    const draft = resume.current;
    const samePasskey = auth.type === "passkey" && draft?.keyId === auth.keyId;
    const canReport = response.state === "available" || response.state === "held_by_you";
    if (!samePasskey) {
      setNote(""); setToRef(""); keys.current.clear();
    }
    if (draft?.step !== "note" || !canReport) { setCategory(""); setSeverity(""); setNote(""); }
    const canHandOver = response.state === "held_by_you" && !response.transfer;
    if (draft?.step !== "handover" || !canHandOver) setToRef("");
    setShift((previous) => {
      const existing = draft && response.shift_options?.find((option) => option.name === previous.name);
      return existing ? { name: existing.name, double: Boolean(previous.double && existing.double_until) }
        : { name: response.shift_options?.[0]?.name ?? "", double: false };
    });
    setSignIn(auth); setLookup(response); setSessionEnded(false); setPasskeyMessage(""); setPasskeyError("");
    resume.current = null;
    setStep(draft?.step === "note" && canReport ? "note" : draft?.step === "handover" && canHandOver ? "handover" : "choose");
  }

  async function submitSignIn(who: Who, pin: string) {
    if (busy) return;
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await withTimeout(assetAction({ token, ...who, pin, action: "lookup" }));
      if (s !== session.current) return;
      if (!r.ok) { setError(r.message ?? "That didn't work."); return; }
      let offer = showPasskeys && "employeeRef" in who && !r.return_only && !r.access_expires_at && !hideOffer.current;
      if (offer) {
        try { offer = localStorage.getItem(passkeyOfferPreference) !== "1"; } catch { /* Storage is optional. */ }
      }
      setOfferPasskey(offer);
      finishSignIn({ type: "pin", access: { ...who, pin } }, r);
    } catch {
      if (s === session.current) setError("No connection. Check your signal and try again.");
    } finally { if (s === session.current) setBusy(false); }
  }

  async function submitPasskey() {
    if (busy) return;
    const s = session.current;
    setBusy(true); setCheckingPasskey(true); setPasskeyMessage(""); setPasskeyError(""); setError(null);
    try {
      const options = await passkeySignInOptionsAction({ token });
      if (s !== session.current) return;
      if (!options.ok) { setPasskeyError(options.message); return; }
      const prompt = await getPasskey(options.options);
      if (s !== session.current) return;
      if (!prompt.ok) {
        if (prompt.reason === "unsupported") setPasskeysHidden(true);
        if (prompt.reason === "failed") setPasskeyError(passkeyPromptMessage(prompt.reason));
        else setPasskeyMessage(passkeyPromptMessage(prompt.reason));
        return;
      }
      const verified = await passkeySignInVerifyAction({ token, challengeId: options.challengeId, response: prompt.response });
      if (s !== session.current) return;
      if (!verified.ok) { setPasskeyError(verified.message); return; }
      const access = { passkeySession: verified.session };
      const response = await assetAction({ token, ...access, action: "lookup" });
      if (s !== session.current) return;
      if (!response.ok) {
        if (response.code === "session_expired") expirePasskey();
        else setPasskeyError(response.message ?? "That passkey didn’t work. Use your Employee ID and PIN instead.");
        return;
      }
      finishSignIn({ type: "passkey", access, keyId: prompt.response.id, expiresAt: verified.expiresAt }, response);
    } catch {
      if (s === session.current) setPasskeyError("Couldn’t connect. Check your signal or use your Employee ID and PIN.");
    } finally {
      if (s === session.current) { setBusy(false); setCheckingPasskey(false); }
    }
  }

  async function submitSetup(v: { employeeRef: string; setupCode: string; pin: string }) {
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await withTimeout(setupPinAction({ token, ...v }));
      if (s !== session.current) return;
      if (r.ok) setSetupDone(true); else setError(r.message ?? "That didn't work.");
    } catch {
      if (s === session.current) setError("No connection. Check your signal and try again.");
    } finally { if (s === session.current) setBusy(false); }
  }

  async function run(action: StaffAction, colleague?: string) {
    if (busy || !signIn) return;
    if (signIn.type === "passkey" && Date.parse(signIn.expiresAt) <= Date.now()) { expirePasskey(); return; }
    const s = session.current;
    setBusy(true); setError(null); setRefused(false);
    // Reused only when the same action is retried, so a double tap or flaky signal never doubles up,
    // while a different action never inherits an earlier key.
    const key = keys.current.get(action) ?? crypto.randomUUID();
    keys.current.set(action, key);
    try {
      const shiftChoice = action === "collect" && shift.name ? shiftChoiceValue(shift.name, shift.double) : undefined;
      const r = await withTimeout(assetAction({ token, ...signIn.access, action, idempotencyKey: key, note: action === "report_fault" ? note || undefined : undefined, faultCategory: action === "report_fault" && category ? category : undefined, faultSeverity: action === "report_fault" && severity ? (severity as "minor" | "major" | "safety") : undefined, toRef: colleague, shiftChoice }));
      if (s !== session.current) return;
      keys.current.delete(action);
      if (r.ok) { setResult(r); setStep("done"); setSignIn(null); }
      else if (r.code === "session_expired") expirePasskey();
      else if (r.code === "rate_limited" || r.code === "invalid_pin" || r.code === "label_invalid") { reset(); setError(r.message ?? "That didn't work."); }
      else { setError(r.message ?? "That didn't work."); setRefused(shouldOfferAnother(r.code)); setStep(action === "offer_transfer" ? "handover" : "choose"); }
    } catch {
      if (s === session.current) setError(NO_SIGNAL_RETRY);
    } finally { if (s === session.current) setBusy(false); }
  }

  // Refresh the count once someone is signed in (the page may have been open a while). Never blocks, never shown as an error.
  const signedIn = !!lookup;
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    labelTasksList(token).then((list) => { if (live) setTaskCounts(summariseTasks(list)); }).catch(() => undefined);
    return () => { live = false; };
  }, [signedIn, token]);
  const state = lookup?.state;
  const canUse = state === "available" || state === "held_by_you";
  const action = state === "held_by_you" ? "return" : "collect";
  const resultAction = result?.action ?? "lookup";
  const access = signIn?.access;
  const passkeyAccess = access && ("passkeySession" in access || "employeeRef" in access) ? access : null;
  return (
    <div className="mx-auto w-full max-w-md px-4 pt-6 pb-4 sm:pt-10">
      <StaffHeading facility={facilityName} title={assetName} />

      {secondsLeft !== null && (
        <p role="status" className="mb-4 rounded-2xl bg-amber-100 p-3 text-center text-base font-semibold text-amber-950">
          This screen will clear in {secondsLeft} seconds. Touch it to keep going.
        </p>
      )}

      {step === "pin" && (
        <div className={staffPanel}>
          {sessionEnded && (
            <div className="rounded-2xl bg-amber-50 p-4 text-amber-950 ring-1 ring-amber-200">
              <h2 ref={endedHeading} tabIndex={-1} className="text-lg font-bold outline-none">Your passkey sign-in has ended</h2>
              <p className="text-base">Sign in again to continue with this item.</p>
            </div>
          )}
          {showPasskeys && (
            <div className="space-y-2 border-b border-brand-line pb-4">
              <button type="button" className={staffPrimary} onClick={submitPasskey} disabled={busy}>
                {checkingPasskey ? "Waiting for your phone…" : "Use your phone’s passkey"}
              </button>
              <p className="text-base text-slate-700">Use your fingerprint, face or screen lock, or sign in below with your Employee ID and PIN.</p>
            </div>
          )}
          <div role="status" className="empty:hidden text-sm text-slate-700">{checkingPasskey ? "Waiting for your phone…" : passkeyMessage}</div>
          <StaffError message={passkeyError} />
          <SignInEntry badgeEnabled={badgeSignin} onSubmit={submitSignIn} onSetup={() => { if (!busy) { setError(null); setStep("setup"); } }} disabled={busy} error={error} />
        </div>
      )}

      {step === "setup" && (
        <div className={staffPanel}>
          <SetupPin disabled={busy} error={error} done={setupDone} onBack={() => { setSetupDone(false); setError(null); setStep("pin"); }} onSubmit={submitSetup} />
        </div>
      )}

      {step === "choose" && lookup && (
        <section aria-labelledby="hi" className={staffPanel}>
          <h2 id="hi" ref={heading} tabIndex={-1} className="wrap-anywhere text-2xl font-extrabold outline-none">Hi {firstName(lookup.staff_name)}</h2>
          <GuestNotice returnOnly={lookup.return_only} expiresAt={lookup.access_expires_at} timezone={timezone} />
          <TaskNotice counts={taskCounts} href={`/a/${token}/tasks`} />
          {canUse && <StatusPill tone={state === "available" ? "good" : "mine"}>{state === "available" ? "Available" : "With you"}</StatusPill>}
          <StaffError message={error} />
          <p role="status" className="sr-only">{busy ? "Waiting for confirmation…" : ""}</p>
          {state === "available" && !!lookup.shift_options?.length && (
            <ShiftPicker options={lookup.shift_options} timezone={timezone} name={shift.name} double={shift.double} disabled={busy} onChange={(name, double) => setShift({ name, double })} />
          )}
          {refused && <TryAnotherPhone onSignOut={reset} />}
          {canUse && !refused && (
            <div className="staff-dock">
              <button type="button" className={`${staffPrimary} justify-between! px-6! text-2xl!`} disabled={busy} onClick={() => run(action)}>
                <span>{busy ? "Working…" : action === "return" ? "Return" : "Collect"}</span>
                <Icon name="arrow" className="size-6" />
              </button>
            </div>
          )}
          {canUse && (
            <div className={`grid gap-3 ${state === "held_by_you" && !lookup.transfer ? "grid-cols-2" : "grid-cols-1"}`}>
              {state === "held_by_you" && !lookup.transfer && (
                <StaffActionTile icon="swap" disabled={busy} onClick={() => { setError(null); setToRef(""); setStep("handover"); }}>Hand over to a colleague</StaffActionTile>
              )}
              <StaffActionTile icon="flag" tone="danger" disabled={busy} onClick={() => { setError(null); setStep("note"); }}>Report fault</StaffActionTile>
            </div>
          )}
          {state === "held_by_you" && lookup.transfer?.direction === "outgoing" && (
            <div className="space-y-3 rounded-2xl bg-brand-50 p-4 text-center text-lg">
              <p>Waiting for <strong>{lookup.transfer.other_name}</strong> to accept. The offer ends at {formatInTimeZone(lookup.transfer.expires_at, timezone)}.</p>
              <button className={staffSecondary} disabled={busy} onClick={() => run("cancel_transfer")}>Cancel the hand-over</button>
            </div>
          )}
          {state === "transfer_offered_to_you" && lookup.transfer && (
            <div className="space-y-3 rounded-2xl bg-brand-50 p-4 text-center text-lg">
              <p><strong>{lookup.transfer.other_name}</strong> wants to hand this item to you.</p>
              <button className={staffPrimary} disabled={busy} onClick={() => run("accept_transfer")}>{busy ? "Working…" : "Accept it"}</button>
              <button className={staffSecondary} disabled={busy} onClick={() => run("decline_transfer")}>No thanks</button>
            </div>
          )}
          {state === "held_by_other" && <StaffNotice>Someone else has this item right now.</StaffNotice>}
          {state === "faulty" && <StaffNotice tone="warn">This item is reported faulty. A manager needs to clear it before it can be used.</StaffNotice>}
          {state === "retired" && <StaffNotice>This item has been retired.</StaffNotice>}
          {state === "inspection_due" && <StaffNotice tone="warn">This item is overdue for a safety check and can&apos;t be collected until a manager records it. Please tell a manager.</StaffNotice>}
          {state === "missing" && <StaffNotice tone="warn">This item is reported missing. If you have found it, please tell a manager.</StaffNotice>}
          <button className={staffQuiet} onClick={reset}>Cancel</button>
        </section>
      )}

      {step === "choose" && showPasskeys && passkeyAccess && (
        <StaffPasskeys token={token} timezone={timezone} access={passkeyAccess} offer={offerPasskey} busy={busy} setBusy={setBusy}
          onDismiss={dismissPasskeyOffer} onExpired={expirePasskey} onPinSignIn={reset} onUnsupported={() => setPasskeysHidden(true)} />
      )}

      {step === "note" && (
        <form className={staffPanel} onSubmit={(e) => { e.preventDefault(); void run("report_fault"); }}>
          <h2 ref={heading} tabIndex={-1} className="text-3xl font-extrabold outline-none">Report a fault</h2>
          {faultCategories.length > 0 && (
            <fieldset>
              <legend className="label">What kind of problem? (optional)</legend>
              <div className="grid grid-cols-2 gap-3">
                {faultCategories.map((c) => (
                  <label key={c.key} className={`flex min-h-16 cursor-pointer items-center justify-center rounded-2xl border-2 px-3 text-center text-lg has-[:focus-visible]:outline-4 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-700 ${category === c.key ? "border-brand-700 bg-brand-50 font-bold text-brand-900" : "border-slate-300 bg-white"}`}>
                    <input type="radio" name="fault-category" className="sr-only" value={c.key} checked={category === c.key} onChange={() => setCategory(c.key)} />
                    {c.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <fieldset>
            <legend className="label">How serious is it? (optional)</legend>
            <div className="grid gap-3">
              {FAULT_SEVERITIES.map((s) => (
                <label key={s.key} className={`flex min-h-16 cursor-pointer items-center rounded-2xl border-2 px-4 text-lg has-[:focus-visible]:outline-4 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-700 ${severity === s.key ? (s.key === "safety" ? "border-red-700 bg-red-50 font-bold text-red-950" : "border-brand-700 bg-brand-50 font-bold text-brand-900") : "border-slate-300 bg-white"}`}>
                  <input type="radio" name="fault-severity" className="sr-only" value={s.key} checked={severity === s.key} onChange={() => setSeverity(s.key)} />
                  {s.label}
                </label>
              ))}
            </div>
            {severity === "safety" && <p className="mt-3 text-lg font-semibold text-red-800">Do not use it. Your manager is told straight away. Hand it to a manager.</p>}
          </fieldset>
          <label className="label" htmlFor="note">{faultCategories.length > 0 ? "Anything to add? (optional)" : "What is wrong? (optional)"}</label>
          <textarea id="note" className="field rounded-2xl! border-2! bg-brand-paper! p-4! text-lg!" rows={3} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          <StaffError message={error} />
          <div className="staff-dock"><button className="btn btn-danger min-h-16! w-full rounded-2xl! text-xl! font-bold!" disabled={busy}>{busy ? "Sending…" : "Report fault"}</button></div>
          <button type="button" className={staffQuiet} onClick={() => setStep("choose")}>Back</button>
        </form>
      )}

      {step === "handover" && (
        <form className={staffPanel} onSubmit={(e) => { e.preventDefault(); if (toRef.trim()) void run("offer_transfer", toRef.trim()); }}>
          <h2 ref={heading} tabIndex={-1} className="text-3xl font-extrabold outline-none">Hand over to a colleague</h2>
          <p className="text-lg text-slate-700">It stays yours until they sign in with their own PIN and accept.</p>
          <label className="label" htmlFor="to-ref">Their Employee ID</label>
          <input id="to-ref" className="field h-16 rounded-2xl! border-2! bg-brand-paper! px-4! text-2xl!" required maxLength={60} value={toRef} onChange={(e) => setToRef(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <StaffError message={error} />
          <button className={staffPrimary} disabled={busy || !toRef.trim()}>{busy ? "Sending…" : "Offer it"}</button>
          <button type="button" className={staffQuiet} onClick={() => { setError(null); setStep("choose"); }}>Back</button>
        </form>
      )}

      {step === "done" && result && (
        <StaffConfirmation action={ACTION_LABEL[resultAction] || "Done"} asset={result.asset?.name ?? assetName}
          at={result.at} dueAt={result.action === "collect" ? result.due_at : undefined} timezone={result.timezone ?? timezone}
          heading={heading} onDone={reset}>
          {result.transfer?.other_name && result.action === "offer_transfer" && <p>Offered to <strong>{result.transfer.other_name}</strong>.</p>}
          {ACTION_NOTE[resultAction] && <p>{ACTION_NOTE[resultAction]}</p>}
        </StaffConfirmation>
      )}
    </div>
  );
}
