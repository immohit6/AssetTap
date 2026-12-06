"use client";
import { useActionState } from "react";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";

export function AuthForm({ mode, action, hidden }: { mode: "login" | "signup"; action: (s: FormState, f: FormData) => Promise<FormState>; hidden?: Record<string, string> }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const login = mode === "login";
  return (
    <form action={formAction} className="card space-y-4">
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div>
        <label htmlFor="email" className="label">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required className="field" />
      </div>
      <div>
        <label htmlFor="password" className="label">Password{login ? "" : " (at least 10 characters)"}</label>
        <input id="password" name="password" type="password" required minLength={login ? 1 : 10}
          autoComplete={login ? "current-password" : "new-password"} className="field" />
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      {state.message && <p role="status" className="rounded-lg bg-brand-50 p-3 font-medium text-brand-900">{state.message}</p>}
      <SubmitButton pendingText={login ? "Logging in…" : "Creating…"}>{login ? "Log in" : "Create account"}</SubmitButton>
      <p className="text-center text-sm text-slate-600">
        {login ? <>New here? <Link className="underline" href="/signup">Create a manager account</Link></> : <>Have an account? <Link className="underline" href="/login">Log in</Link></>}
      </p>
    </form>
  );
}
