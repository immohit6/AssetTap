"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Card } from "@/components/ui";
import { lookupPasswordResetAction, sendPasswordResetAction, type ResetLookup } from "../platform-actions";

/** Find a customer manager, call them back on the number on file, then e-mail them a reset link. The operator never sees the link. */
export function PasswordResetPanel() {
  const [state, lookup] = useActionState(lookupPasswordResetAction, {} as ResetLookup);
  const p = state.person;
  const blocked = p ? p.is_platform_staff || p.is_self || p.organisations.length === 0 || p.sent_last_hour >= 3 : false;
  return (
    <Card title="Send a password reset link" className="mb-6">
      <p className="mb-3 text-sm text-slate-700">
        For a customer manager who can&apos;t use &quot;Forgot password&quot; themselves. The link goes only to the email already on their account,
        never to an address given on the phone, and expires in one hour. You never see the link or set the password. Before you send it, call
        them back on the phone number on file and confirm who they are. Each send needs a fresh authenticator code and is permanently logged.
      </p>
      <form action={lookup} className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <label htmlFor="reset-email" className="label">Email on the customer&apos;s account</label>
          <input id="reset-email" name="email" type="email" required maxLength={254} autoComplete="off" className="field" />
        </div>
        <SubmitButton pendingText="Looking up…" className="btn btn-secondary">Find account</SubmitButton>
      </form>
      <p role="alert" aria-live="polite" className="mt-2 min-h-5 text-sm font-medium text-red-700">{state.error ?? ""}</p>
      {state.notFound && <Alert tone="info">No account has that email address. Check the spelling with the customer.</Alert>}
      {p && (
        <div className="mt-2 space-y-3 rounded-lg border border-slate-200 p-3">
          <div className="grid gap-1 text-sm sm:grid-cols-2">
            <p><strong>{p.full_name || p.email}</strong> · <span className="break-all">{p.email}</span></p>
            <p>Phone on file: {p.phone_on_file || <em>none</em>}</p>
            <p className="sm:col-span-2">Organisations: {p.organisations.length ? p.organisations.map((o) => `${o.name} (${o.role.replace(/_/g, " ")})`).join(", ") : "none"}</p>
            <p>Authenticator: {p.has_authenticator ? "set up (still needed after the reset)" : "not set up"}</p>
            <p>Links sent in the last hour: {p.sent_last_hour}</p>
          </div>
          {p.is_platform_staff ? <Alert tone="warning">This is a platform staff account. It can only be recovered through the separate platform recovery procedure.</Alert>
            : p.is_self ? <Alert tone="warning">This is your own account. Use &quot;Forgot password&quot; on the login page.</Alert>
            : p.organisations.length === 0 ? <Alert tone="warning">This account does not belong to a customer organisation.</Alert>
            : p.sent_last_hour >= 3 ? <Alert tone="warning">Three links were already sent in the last hour. Ask them to use the newest one.</Alert> : null}
          {!p.phone_on_file && !blocked && <Alert tone="warning">There is no phone number on file. Confirm who they are another way you trust (for example the organisation&apos;s owner) and record it below.</Alert>}
          {!blocked && (
            <form action={sendPasswordResetAction} className="grid gap-3">
              <input type="hidden" name="user" value={p.user_id} />
              <div>
                <label htmlFor="reset-verification" className="label">How did you confirm who they are?</label>
                <input id="reset-verification" name="verification" required minLength={10} maxLength={300} className="field"
                  placeholder="e.g. Called the number on file, confirmed name, organisation and facility" />
              </div>
              <div><SubmitButton pendingText="Sending…">Send reset link to {p.email}</SubmitButton></div>
            </form>
          )}
        </div>
      )}
    </Card>
  );
}
