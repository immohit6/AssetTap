"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";
import { platformLoginAction } from "./actions";

export function PlatformLoginForm() {
  const [state, action] = useActionState(platformLoginAction, {} as FormState);
  return (
    <form action={action} className="card space-y-4">
      <div><label htmlFor="email" className="label">Email</label><input id="email" name="email" type="email" autoComplete="username" required className="field" /></div>
      <div><label htmlFor="password" className="label">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required className="field" /></div>
      <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      <SubmitButton pendingText="Signing in…">Sign in</SubmitButton>
    </form>
  );
}
