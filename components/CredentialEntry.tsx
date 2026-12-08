"use client";
import { useEffect, useRef, useState } from "react";
import { StaffFeedback } from "@/components/StaffPresentation";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

export function CredentialEntry({ onSubmit, disabled, error, keypad = false }: {
  onSubmit: (credential: string) => void;
  disabled?: boolean;
  error?: string | null;
  keypad?: boolean;
}) {
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const [padOpen, setPadOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (error && !disabled && !padOpen) inputRef.current?.focus();
  }, [error, disabled, padOpen]);

  return (
    <form
      className="mx-auto w-full max-w-md space-y-4 rounded-3xl border border-[#d7e1d9] bg-white p-5 shadow-[0_16px_44px_-32px_#123a33] sm:p-7"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = value.trim();
        if (!trimmed || disabled) return;
        setValue("");
        setShow(false);
        onSubmit(trimmed);
      }}
    >
      <label htmlFor="credential" className="block text-lg font-bold text-[#123a33]">Enter your Employee ID or PIN</label>
      <div className="relative">
        <input
          ref={inputRef}
          id="credential"
          name="credential"
          autoFocus
          required
          maxLength={40}
          type={show ? "text" : "password"}
          inputMode={padOpen ? "none" : undefined}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          disabled={disabled}
          className="field h-14 rounded-xl! border-[#becfc5]! bg-[#f7f7ef]! pr-20! font-mono! text-lg! tracking-wide placeholder:font-sans placeholder:text-base placeholder:tracking-normal placeholder:text-slate-600"
          placeholder="Employee ID or PIN"
        />
        <button
          type="button"
          aria-controls="credential"
          disabled={disabled}
          className="absolute inset-y-1 right-1 min-w-16 rounded-lg px-2 text-sm font-semibold text-brand-700 hover:bg-brand-100 disabled:opacity-50"
          onClick={() => setShow(!show)}
        >
          {show ? "Hide" : "Show"}<span className="sr-only"> entry</span>
        </button>
      </div>

      {keypad && (
        <div>
          <button
            type="button"
            aria-expanded={padOpen}
            aria-controls="credential-keypad"
            disabled={disabled}
            onClick={() => setPadOpen(!padOpen)}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
          >
            {padOpen ? "Hide keypad" : "Use on-screen keypad"}
          </button>
          <div id="credential-keypad" hidden={!padOpen}>
            <fieldset disabled={disabled} className="mt-2 grid grid-cols-3 gap-2">
              <legend className="sr-only">Numeric keypad</legend>
              {DIGITS.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  onClick={() => setValue((entry) => `${entry}${digit}`.slice(0, 40))}
                  className={`btn btn-secondary h-12 rounded-xl! border-[#d7e1d9]! bg-[#f5f8f5]! text-xl! tabular-nums hover:bg-brand-100! ${digit === "0" ? "col-start-2" : ""}`}
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                disabled={!value}
                onClick={() => setValue((entry) => entry.slice(0, -1))}
                className="btn btn-secondary h-12 rounded-xl! border-[#d7e1d9]! px-2 text-sm!"
              >
                Delete
              </button>
            </fieldset>
          </div>
        </div>
      )}

      <StaffFeedback error>{disabled ? null : error}</StaffFeedback>
      <button
        type="submit"
        disabled={disabled || value.trim().length === 0}
        className="btn btn-primary min-h-13! w-full justify-between! rounded-xl! px-4! text-lg! motion-safe:active:scale-[.99]"
      >
        <span aria-live="polite">{disabled ? "Checking…" : "Continue"}</span><span aria-hidden="true" className="mr-1 size-2 rotate-45 border-t-2 border-r-2 border-current" />
      </button>
    </form>
  );
}
