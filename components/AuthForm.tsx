"use client";
import { useActionState } from "react";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";

export function AuthForm({ mode, action }: { mode: "login" | "signup"; action: (s: FormState, f: FormData) => Promise<FormState> }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const login = mode === "login";
  return (
    <form action={formAction} className="space-y-4">
      <div>
        <label htmlFor="email" className="label">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required className="field" />
      </div>
      <div>
        <label htmlFor="password" className="label">Password{login ? "" : " (at least 10 characters)"}</label>
        <input id="password" name="password" type="password" required minLength={login ? 1 : 10}
          autoComplete={login ? "current-password" : "new-password"} className="field" />
      </div>
      <p role="alert" aria-live="polite" className="text-sm font-medium text-red-700 empty:my-0">{state.error ?? ""}</p>
      {state.message && <p role="status" className="rounded-lg bg-brand-50 p-3 font-medium text-brand-900">{state.message}</p>}
      <SubmitButton className="btn btn-primary w-full rounded-full!" pendingText={login ? "Logging in…" : "Creating…"}>{login ? "Log in" : "Create account"}</SubmitButton>
      <p className="text-center text-sm text-slate-600">
        {login ? <>New here? <Link className="underline" href="/signup">Create a manager account</Link></> : <>Have an account? <Link className="underline" href="/login">Log in</Link></>}
      </p>
    </form>
  );
}
