"use client";
import { useEffect, useId, useRef, useState } from "react";
import { normaliseBadge, PIN_REGEX } from "@/lib/pin-format";
import { readTagSerial } from "@/lib/web-nfc";
import { useWebNfc } from "@/components/useWebNfc";
import { staffPrimary, staffSecondary } from "@/components/StaffPresentation";

/** Who is signing in: a typed Employee ID, or (where a manager switched it on) a tapped badge. A PIN is needed either way. */
export type Who = { employeeRef: string } | { badge: string };

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
const inputClass = "field h-14 rounded-xl! bg-brand-paper!";

/**
 * Two-step staff sign-in: who you are (Employee ID, not secret) and then your PIN (secret, masked).
 * Each step is its own screen so the right keyboard shows up, focus lands in the box, and a mistake in one
 * place never clears the other. The PIN is cleared the moment it is submitted; nothing lingers here.
 * While a request runs the box is read-only (not disabled) so keyboard and screen-reader focus is never dropped.
 * Where `badgeEnabled`, "Tap your badge" is offered as another way to say who you are. A USB card reader types the badge number
 * and presses Enter, so it works on any tablet; a phone with browser NFC can read it directly. The PIN step is identical.
 */
export function SignInEntry({ onSubmit, onSetup, disabled, error, intro, badgeEnabled, keypad = false }: {
  onSubmit: (who: Who, pin: string) => void;
  onSetup: () => void;
  disabled?: boolean;
  error?: string | null;
  intro?: string;
  badgeEnabled?: boolean;
  keypad?: boolean;
}) {
  const [step, setStep] = useState<"id" | "badge" | "pin">("id");
  const [ref, setRef] = useState("");
  const [badge, setBadge] = useState("");
  const [badgeText, setBadgeText] = useState("");
  const [badgeNote, setBadgeNote] = useState<string | null>(null);
  const phoneNfc = useWebNfc();
  const badgeBox = useRef<HTMLInputElement>(null);
  const scanAbort = useRef<AbortController | null>(null);
  const [pin, setPin] = useState("");
  const [show, setShow] = useState(false);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const keypadId = useId();
  const idBox = useRef<HTMLInputElement>(null);
  const pinBox = useRef<HTMLInputElement>(null);

  useEffect(() => { (step === "id" ? idBox : step === "badge" ? badgeBox : pinBox).current?.focus(); }, [step]);
  useEffect(() => { if (error) pinBox.current?.focus(); }, [error]);
  useEffect(() => () => scanAbort.current?.abort(), []);

  function takeBadge(raw: string) {
    const clean = normaliseBadge(raw);
    setBadgeText("");
    if (!clean) { setBadgeNote("That didn't read as a badge. Tap it again, or go back and use your Employee ID."); badgeBox.current?.focus(); return; }
    setBadge(clean); setRef(""); setBadgeNote(null); setStep("pin");
  }

  async function scanWithPhone() {
    scanAbort.current?.abort();
    const ctl = new AbortController(); scanAbort.current = ctl;
    const timer = setTimeout(() => ctl.abort(), 20_000);
    setBadgeNote("Hold your badge against the back of the phone…");
    try { takeBadge(await readTagSerial(ctl.signal)); }
    catch (e) { setBadgeNote(ctl.signal.aborted ? "Nothing was tapped. Try again." : (e instanceof Error ? e.message : "Couldn't read that.")); }
    finally { clearTimeout(timer); }
  }

  return (
    <div className="mx-auto w-full max-w-sm space-y-3">
      {intro && <p className="text-center text-slate-700">{intro}</p>}
      {step === "id" ? (
        <form
          className="space-y-3"
          onSubmit={(e) => { e.preventDefault(); if (ref.trim() && !disabled) setStep("pin"); }}
        >
          <label htmlFor="employee-id" className="block text-lg font-semibold">Your Employee ID</label>
          <input
            ref={idBox} id="employee-id" name="employee-id" required maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next"
            className={`${inputClass} text-lg!`} aria-describedby="employee-id-help"
          />
          <p id="employee-id-help" className="text-sm text-slate-700">Find it on your badge or roster.</p>
          <button type="submit" disabled={ref.trim().length === 0} className={staffPrimary}>Next</button>
          {badgeEnabled && <button type="button" onClick={() => { setBadgeNote(null); setStep("badge"); }} className={staffSecondary}>Tap your badge instead</button>}
          <button type="button" onClick={onSetup} className={staffSecondary}>First time? Set up my PIN</button>
        </form>
      ) : step === "badge" ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!disabled) takeBadge(badgeText); }}>
          <label htmlFor="badge" className="block text-lg font-semibold">Tap your badge on the reader</label>
          <input
            ref={badgeBox} id="badge" name="badge" value={badgeText} onChange={(e) => setBadgeText(e.target.value)} maxLength={60}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="none" enterKeyHint="go"
            data-lpignore="true" data-1p-ignore="true" data-form-type="other"
            className={`${inputClass} text-lg!`} aria-describedby="badge-help"
          />
          <p id="badge-help" role="status" className="text-sm text-slate-700">
            {badgeNote ?? "Hold your badge on the card reader. If it doesn't fill in by itself, type the number printed on it and press Enter."}
          </p>
          {phoneNfc && <button type="button" onClick={scanWithPhone} className={staffSecondary}>Tap with this phone</button>}
          <button type="submit" disabled={badgeText.trim().length === 0} className={staffPrimary}>Next</button>
          <button type="button" onClick={() => { scanAbort.current?.abort(); setBadgeText(""); setBadgeNote(null); setStep("id"); }} className={staffSecondary}>Use my Employee ID instead</button>
        </form>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!PIN_REGEX.test(pin) || disabled) return;
            const p = pin;
            setPin("");
            setShow(false);
            onSubmit(badge ? { badge } : { employeeRef: ref.trim() }, p);
          }}
        >
          <p className="wrap-anywhere text-sm text-slate-700">{badge ? <>Signing in with your <strong>badge</strong></> : <>Signing in as <strong className="font-mono">{ref.trim()}</strong></>}</p>
          <label htmlFor="pin" className="block text-lg font-semibold">Your 6-digit PIN</label>
          <input
            ref={pinBox} id="pin" name="pin" required inputMode={keypadOpen ? "none" : "numeric"} pattern="[0-9]*" maxLength={6}
            type={show ? "text" : "password"} value={pin} onChange={(e) => { if (!disabled) setPin(e.target.value.replace(/\D/g, "")); }}
            readOnly={disabled} aria-busy={disabled || undefined}
            autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            data-lpignore="true" data-1p-ignore="true" data-form-type="other"
            className={`${inputClass} text-center font-mono! text-2xl! tracking-[0.4em]`} aria-describedby="signin-status"
          />
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={show} disabled={disabled} onChange={(e) => setShow(e.target.checked)}
                className="size-4 accent-brand-700" /> Show what I type
            </label>
            {keypad && (
              <button type="button" aria-expanded={keypadOpen} aria-controls={keypadId}
                disabled={disabled} onClick={() => setKeypadOpen(!keypadOpen)}
                className="min-h-11 rounded-lg px-2 text-sm font-semibold text-brand-700 enabled:hover:bg-brand-50 disabled:opacity-50">
                {keypadOpen ? "Hide keypad" : "Use on-screen keypad"}
              </button>
            )}
          </div>
          {keypad && (
            <div id={keypadId} hidden={!keypadOpen}>
              <fieldset disabled={disabled} className="grid grid-cols-3 gap-2">
                <legend className="sr-only">Numeric PIN keypad</legend>
                {DIGITS.map((digit) => (
                  <button key={digit} type="button" onClick={() => setPin((value) => `${value}${digit}`.slice(0, 6))}
                    className={`${staffSecondary} min-h-12! text-lg! ${digit === "0" ? "col-start-2" : ""}`}>
                    {digit}
                  </button>
                ))}
                <button type="button" disabled={!pin} onClick={() => setPin((value) => value.slice(0, -1))}
                  className={`${staffSecondary} min-h-12! px-1! text-sm!`}>
                  Delete<span className="sr-only"> digit</span>
                </button>
              </fieldset>
            </div>
          )}
          <p id="signin-status" role="status" className={`text-sm font-semibold ${error && !disabled ? "rounded-xl bg-red-50 p-3 text-red-900" : "sr-only"}`}>
            {disabled ? "Checking…" : (error ?? "")}
          </p>
          <button type="submit" disabled={disabled || !PIN_REGEX.test(pin)} className={staffPrimary}>{disabled ? "Checking…" : "Continue"}</button>
          <button type="button" onClick={() => { setPin(""); setShow(false); setKeypadOpen(false); setBadge(""); setStep("id"); }}
            className={staffSecondary} disabled={disabled}>Not me / change ID</button>
        </form>
      )}
    </div>
  );
}
