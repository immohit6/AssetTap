"use client";
import { useState } from "react";
import { PIN_LENGTH } from "@/lib/pin-format";

/** Large touch keypad. Calls onComplete with the 6 digits. The PIN is only ever held in memory. */
export function PinPad({ onComplete, disabled, error, label = "Enter your 6-digit PIN" }: {
  onComplete: (pin: string) => void; disabled?: boolean; error?: string | null; label?: string;
}) {
  const [pin, setPin] = useState("");

  // The digits are handed over and cleared immediately: nothing lingers in this component after submit.
  function push(d: string) {
    if (disabled || pin.length >= PIN_LENGTH) return;
    const next = pin + d;
    if (next.length === PIN_LENGTH) { setPin(""); onComplete(next); }
    else setPin(next);
  }
  const back = () => !disabled && setPin((p) => p.slice(0, -1));

  function onKey(e: React.KeyboardEvent) {
    if (/^\d$/.test(e.key)) push(e.key);
    else if (e.key === "Backspace") back();
  }

  return (
    <div onKeyDown={onKey} className="mx-auto w-full max-w-xs" role="group" aria-labelledby="pin-label">
      <p id="pin-label" className="text-center text-lg font-semibold">{label}</p>
      <div className="my-4 flex justify-center gap-3" role="img" aria-label={`${pin.length} of ${PIN_LENGTH} digits entered`}>
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span key={i} className={`h-4 w-4 rounded-full border-2 border-brand-700 ${i < pin.length ? "bg-brand-700" : "bg-white"}`} />
        ))}
      </div>
      <p aria-live="assertive" className="min-h-6 text-center font-medium text-red-700">{disabled ? <span className="text-slate-600">Checking…</span> : (error ?? "")}</p>
      <div className="mt-2 grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" onClick={() => push(d)} disabled={disabled}
            className="btn btn-secondary h-16 text-2xl" aria-label={d}>{d}</button>
        ))}
        <button type="button" onClick={() => setPin("")} disabled={disabled} className="btn btn-secondary h-16 text-base">Clear</button>
        <button type="button" onClick={() => push("0")} disabled={disabled} className="btn btn-secondary h-16 text-2xl" aria-label="0">0</button>
        <button type="button" onClick={back} disabled={disabled} className="btn btn-secondary h-16 text-base" aria-label="Delete last digit">⌫</button>
      </div>
    </div>
  );
}
