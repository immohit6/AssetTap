"use client";
import { useEffect, useRef, useState } from "react";
import { PIN_REGEX } from "@/lib/pin-format";

/**
 * Two-step staff sign-in: who you are (Employee ID, not secret) and then your PIN (secret, masked).
 * Each step is its own screen so the right keyboard shows up, focus lands in the box, and a mistake in one
 * place never clears the other. The PIN is cleared the moment it is submitted; nothing lingers here.
 * While a request runs the box is read-only (not disabled) so keyboard and screen-reader focus is never dropped.
 */
export function SignInEntry({ onSubmit, onSetup, disabled, error, intro }: {
  onSubmit: (employeeRef: string, pin: string) => void;
  onSetup: () => void;
  disabled?: boolean;
  error?: string | null;
  intro?: string;
}) {
  const [step, setStep] = useState<"id" | "pin">("id");
  const [ref, setRef] = useState("");
  const [pin, setPin] = useState("");
  const [show, setShow] = useState(false);
  const idBox = useRef<HTMLInputElement>(null);
  const pinBox = useRef<HTMLInputElement>(null);

  useEffect(() => { (step === "id" ? idBox : pinBox).current?.focus(); }, [step]);
  useEffect(() => { if (error) pinBox.current?.focus(); }, [error]);

  return (
    <div className="mx-auto w-full max-w-sm space-y-3">
      {intro && <p className="text-center text-slate-700">{intro}</p>}
      {step === "id" ? (
        <form
          className="space-y-3"
          onSubmit={(e) => { e.preventDefault(); if (ref.trim() && !disabled) setStep("pin"); }}
        >
          <label htmlFor="employee-id" className="block text-center text-lg font-semibold">Your Employee ID</label>
          <input
            ref={idBox} id="employee-id" name="employee-id" required maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next"
            className="field h-14 text-center text-2xl" aria-describedby="employee-id-help"
          />
          <p id="employee-id-help" className="text-center text-sm text-slate-600">It is on your badge or roster. It is not secret.</p>
          <button type="submit" disabled={ref.trim().length === 0} className="btn btn-primary h-14 w-full text-xl">Next</button>
          <button type="button" onClick={onSetup} className="btn btn-secondary w-full">First time? Set up my PIN</button>
        </form>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!PIN_REGEX.test(pin) || disabled) return;
            const p = pin;
            setPin("");
            onSubmit(ref.trim(), p);
          }}
        >
          <p className="text-center text-sm text-slate-600">Signing in as <strong className="font-mono">{ref.trim()}</strong></p>
          <label htmlFor="pin" className="block text-center text-lg font-semibold">Your 6-digit PIN</label>
          <input
            ref={pinBox} id="pin" name="pin" required inputMode="numeric" pattern="[0-9]*" maxLength={6}
            type={show ? "text" : "password"} value={pin} onChange={(e) => { if (!disabled) setPin(e.target.value.replace(/\D/g, "")); }}
            readOnly={disabled} aria-busy={disabled || undefined}
            autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            data-lpignore="true" data-1p-ignore="true" data-form-type="other"
            className="field h-14 text-center text-3xl tracking-[0.5em]" aria-describedby="signin-status"
          />
          <label className="flex items-center justify-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="h-4 w-4" /> Show what I type
          </label>
          <p id="signin-status" role="status" className="min-h-6 text-center font-medium text-red-700">
            {disabled ? <span className="text-slate-600">Checking…</span> : (error ?? "")}
          </p>
          <button type="submit" disabled={disabled || !PIN_REGEX.test(pin)} className="btn btn-primary h-14 w-full text-xl">Continue</button>
          <button type="button" onClick={() => { setPin(""); setStep("id"); }} className="btn btn-secondary w-full" disabled={disabled}>Not me / change ID</button>
        </form>
      )}
    </div>
  );
}
