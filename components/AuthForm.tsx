"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { CustomerConsent, type CustomerConsentOptions } from "@/components/CustomerConsent";
import type { FormState } from "@/lib/form-state";

type Mode = "login" | "signup";

export function AuthForm({ mode, action, hidden, consent }: { mode: Mode; action: (s: FormState, f: FormData) => Promise<FormState>; hidden?: Record<string, string>; consent?: CustomerConsentOptions }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const [mismatch, setMismatch] = useState(false);
  const login = mode === "login";
  const existing = state.message === "existing_account";
  const check = (form: HTMLFormElement) => {
    const p = (form.elements.namedItem("password") as HTMLInputElement | null)?.value ?? "";
    const c = (form.elements.namedItem("confirmPassword") as HTMLInputElement | null)?.value ?? "";
    setMismatch(c.length > 0 && p !== c);
  };
  return (
    <form action={formAction} className="card space-y-4" onChange={login ? undefined : (e) => check(e.currentTarget)}>
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {!login && (
        <>
          <div>
            <label htmlFor="fullName" className="label">Your full name</label>
            <input id="fullName" name="fullName" autoComplete="name" required minLength={2} maxLength={120} className="field" />
          </div>
          <div>
            <label htmlFor="phone" className="label">Phone number</label>
            <input id="phone" name="phone" type="tel" autoComplete="tel" required maxLength={40} inputMode="tel" aria-describedby="phone-help" className="field" placeholder="e.g. 0412 345 678" />
            <p id="phone-help" className="mt-1 text-sm text-slate-600">So the Asset Tap team can help you get set up. We never share it.</p>
          </div>
        </>
      )}
      <div>
        <label htmlFor="email" className="label">{login ? "Email" : "Work email"}</label>
        <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} className="field" />
      </div>
      <div>
        <label htmlFor="password" className="label">Password{login ? "" : " (at least 10 characters)"}</label>
        <input id="password" name="password" type="password" required minLength={login ? 1 : 10} maxLength={128}
          autoComplete={login ? "current-password" : "new-password"} className="field" />
      </div>
      {!login && (
        <div>
          <label htmlFor="confirmPassword" className="label">Type the password again</label>
          <input id="confirmPassword" name="confirmPassword" type="password" required minLength={10} maxLength={128} autoComplete="new-password"
            aria-invalid={mismatch} aria-describedby="confirm-help" className="field" />
          <p id="confirm-help" role="status" aria-live="polite" className="mt-1 min-h-5 text-sm font-medium text-red-700">{mismatch ? "The two passwords don't match yet." : ""}</p>
        </div>
      )}
      <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      {existing && (
        <div className="rounded-lg bg-brand-50 p-3 text-brand-900">
          <p className="flex flex-wrap gap-3">
            <Link className="btn btn-primary" href="/login">Log in</Link>
            <Link className="btn btn-secondary" href="/forgot-password">Forgot your password?</Link>
          </p>
        </div>
      )}
      {state.message && !existing && <p role="status" className="rounded-lg bg-brand-50 p-3 font-medium text-brand-900">{state.message}</p>}
      {!login && <CustomerConsent {...consent} />}
      <SubmitButton pendingText={login ? "Logging in…" : "Creating…"}>{login ? "Log in" : "Create account"}</SubmitButton>
      <p className="text-center text-sm text-slate-600">
        {login
          ? <><Link className="underline" href="/forgot-password">Forgot your password?</Link><span aria-hidden="true"> · </span>New here? <Link className="underline" href="/signup">Create a manager account</Link></>
          : <>Have an account? <Link className="underline" href="/login">Log in</Link></>}
      </p>
    </form>
  );
}
