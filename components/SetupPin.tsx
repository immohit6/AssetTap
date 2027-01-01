"use client";
import { useEffect, useRef, useState } from "react";
import { pinProblem } from "@/lib/pin-rules";
import { PIN_REGEX } from "@/lib/pin-format";

/**
 * First-time PIN setup: Employee ID + the one-time setup code from a manager + a new PIN typed twice.
 * Obvious PINs are refused before anything is sent. Nothing typed here is kept after submitting.
 */
export function SetupPin({ onSubmit, onBack, disabled, error, done }: {
  onSubmit: (v: { employeeRef: string; setupCode: string; pin: string }) => void;
  onBack: () => void;
  disabled?: boolean;
  error?: string | null;
  done?: boolean;
}) {
  const [ref, setRef] = useState("");
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => { if (error || local || done) status.current?.focus(); }, [error, local, done]);

  if (done) {
    return (
      <div className="mx-auto w-full max-w-sm space-y-3 text-center">
        <p ref={status} tabIndex={-1} role="status" className="text-xl font-bold outline-none">Your PIN is set.</p>
        <p className="text-slate-700">Next time, enter your Employee ID and this PIN. Keep your PIN to yourself.</p>
        <button type="button" onClick={onBack} className="btn btn-primary min-h-16! w-full rounded-2xl! text-xl! font-bold!">Sign in now</button>
      </div>
    );
  }

  return (
    <form
      className="mx-auto w-full max-w-sm space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (disabled) return;
        if (!PIN_REGEX.test(pin)) return setLocal("Use exactly 6 digits for your PIN.");
        if (pin !== again) return setLocal("The two PINs don't match.");
        const problem = pinProblem(pin, ref);
        if (problem) return setLocal(problem);
        setLocal(null);
        const v = { employeeRef: ref.trim(), setupCode: code, pin };
        setPin(""); setAgain(""); setCode("");
        onSubmit(v);
      }}
    >
      <h2 className="text-center text-3xl font-extrabold">Set up your PIN</h2>
      <p className="text-center text-base text-slate-700">Ask your manager for a setup code. It works once and expires after 7 days.</p>
      <div>
        <label htmlFor="s-ref" className="label">Employee ID</label>
        <input ref={first} id="s-ref" required maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)} className="field h-16 rounded-2xl! border-2! bg-brand-paper! px-4! text-xl!" autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </div>
      <div>
        <label htmlFor="s-code" className="label">Setup code (8 characters)</label>
        <input id="s-code" required maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} className="field h-16 rounded-2xl! border-2! bg-brand-paper! px-4! font-mono text-xl! uppercase tracking-widest" autoComplete="off" autoCapitalize="characters" spellCheck={false} />
      </div>
      <div>
        <label htmlFor="s-pin" className="label">Choose a 6-digit PIN</label>
        <input id="s-pin" required inputMode="numeric" pattern="[0-9]*" maxLength={6} type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} className="field tracking-[0.4em]" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" />
      </div>
      <div>
        <label htmlFor="s-pin2" className="label">Type the PIN again</label>
        <input id="s-pin2" required inputMode="numeric" pattern="[0-9]*" maxLength={6} type="password" value={again} onChange={(e) => setAgain(e.target.value.replace(/\D/g, ""))} className="field tracking-[0.4em]" autoComplete="new-password" data-lpignore="true" data-1p-ignore="true" />
      </div>
      <p ref={status} tabIndex={-1} role="status" className="min-h-6 text-center font-medium text-red-700 outline-none">{disabled ? <span className="text-slate-600">Saving…</span> : (local ?? error ?? "")}</p>
      <button type="submit" disabled={disabled} className="btn btn-primary min-h-16! w-full rounded-2xl! text-xl! font-bold!">Save my PIN</button>
      <button type="button" onClick={onBack} disabled={disabled} className="btn btn-secondary min-h-14! w-full rounded-2xl! text-lg!">Back</button>
    </form>
  );
}
