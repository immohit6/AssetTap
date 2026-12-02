"use client";
import { useState } from "react";

/**
 * Sign-in box for staff: Employee ID or PIN. Masked by default (shoulder surfing on a shared tablet), focused
 * straight away so a sign-in is type + Enter, and cleared the moment it is submitted so nothing lingers here.
 */
export function CredentialEntry({ onSubmit, disabled, error, label = "Enter your Employee ID or PIN" }: {
  onSubmit: (credential: string) => void; disabled?: boolean; error?: string | null; label?: string;
}) {
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);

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
        id="credential" name="credential" autoFocus required maxLength={40}
        type={show ? "text" : "password"} value={value} onChange={(e) => setValue(e.target.value)}
        autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" disabled={disabled}
        className="field h-14 text-center text-2xl tracking-widest" aria-describedby="credential-status"
      />
      <label className="flex items-center justify-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="h-4 w-4" /> Show what I type
      </label>
      <p id="credential-status" aria-live="assertive" className="min-h-6 text-center font-medium text-red-700">
        {disabled ? <span className="text-slate-600">Checking…</span> : (error ?? "")}
      </p>
      <button type="submit" disabled={disabled || value.trim().length === 0} className="btn btn-primary h-14 w-full text-xl">Continue</button>
    </form>
  );
}
