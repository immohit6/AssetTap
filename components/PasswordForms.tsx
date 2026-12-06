"use client";
import { useActionState } from "react";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";
import { forgotPasswordAction, resetPasswordAction } from "@/app/auth-actions";

export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, {} as FormState);
  return (
    <form action={action} className="card space-y-4">
      <div>
        <label htmlFor="email" className="label">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} className="field" />
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      {state.message && <p role="status" className="rounded-lg bg-brand-50 p-3 font-medium text-brand-900">{state.message}</p>}
      <SubmitButton pendingText="Sending…">Send reset link</SubmitButton>
      <p className="text-center text-sm text-slate-600"><Link className="underline" href="/login">Back to log in</Link></p>
    </form>
  );
}

export function ResetPasswordForm() {
  const [state, action] = useActionState(resetPasswordAction, {} as FormState);
  return (
    <form action={action} className="card space-y-4">
      <div>
        <label htmlFor="password" className="label">New password (at least 10 characters)</label>
        <input id="password" name="password" type="password" required minLength={10} maxLength={128} autoComplete="new-password" className="field" />
      </div>
      <div>
        <label htmlFor="confirmPassword" className="label">Type the new password again</label>
        <input id="confirmPassword" name="confirmPassword" type="password" required minLength={10} maxLength={128} autoComplete="new-password" className="field" />
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      <SubmitButton pendingText="Saving…">Save new password</SubmitButton>
    </form>
  );
}
