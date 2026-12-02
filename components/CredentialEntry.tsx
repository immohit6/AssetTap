"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Sign-in box for staff: Employee ID or PIN. Masked by default (shoulder surfing on a shared tablet), focused
 * straight away so a sign-in is type + Enter, and cleared the moment it is submitted so nothing lingers here.
 * While a request is running the box is read-only (not disabled) so keyboard and screen-reader focus is never
 * dropped, and focus returns to it when an error is shown.
 */
export function CredentialEntry({ onSubmit, disabled, error, label = "Enter your Employee ID or PIN" }: {
  onSubmit: (credential: string) => void; disabled?: boolean; error?: string | null; label?: string;
}) {
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (error) input.current?.focus(); }, [error]);

  return (
    <form
      className="mx-auto w-full max-w-sm space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const v = value.trim();
        if (!v || disabled) return;
        setValue("");
        onSubmit(v);
      }}
    >
      <label htmlFor="credential" className="block text-center text-lg font-semibold">{label}</label>
      <input
        ref={input} id="credential" name="credential" autoFocus required maxLength={40}
        type={show ? "text" : "password"} value={value} onChange={(e) => { if (!disabled) setValue(e.target.value); }}
        readOnly={disabled} aria-busy={disabled || undefined}
        autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go"
        data-lpignore="true" data-1p-ignore="true" data-form-type="other"
        className="field h-14 text-center text-2xl tracking-widest" aria-describedby="credential-status"
      />
      <label className="flex items-center justify-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="h-4 w-4" /> Show what I type
      </label>
      <p id="credential-status" role="status" className="min-h-6 text-center font-medium text-red-700">
        {disabled ? <span className="text-slate-600">Checking…</span> : (error ?? "")}
      </p>
      <button type="submit" disabled={disabled || value.trim().length === 0} className="btn btn-primary h-14 w-full text-xl">Continue</button>
    </form>
  );
}
