"use client";
import { useActionState, useState, useTransition } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { challengeAction, confirmEnrolAction, startEnrolAction, type MfaState } from "@/app/mfa/actions";

function CodeField({ describedBy }: { describedBy?: string }) {
  return (
    <div>
      <label htmlFor="code" className="label">6-digit code</label>
      <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 \-]*" maxLength={10} required
        aria-describedby={describedBy} className="field text-center text-2xl tracking-widest" />
    </div>
  );
}

function Challenge() {
  const [state, action] = useActionState(challengeAction, {} as MfaState);
  return (
    <form action={action} className="card space-y-4">
      <p>Open your authenticator app and enter the 6-digit code for AssetTap.</p>
      <CodeField describedBy="mfa-error" />
      <p id="mfa-error" role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      <SubmitButton pendingText="Checking…">Continue</SubmitButton>
    </form>
  );
}

function Enrol() {
  const [started, setStarted] = useState<MfaState>({});
  const [pending, start] = useTransition();
  const [state, action] = useActionState(confirmEnrolAction, {} as MfaState);
  const enrol = started.enrol;
  if (!enrol) {
    return (
      <div className="card space-y-4">
        <p>Managers who can change who has access must sign in with a second step. You will need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
        <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{started.error ?? ""}</p>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => start(async () => setStarted(await startEnrolAction()))}>
          {pending ? "Starting…" : "Set up authenticator app"}
        </button>
      </div>
    );
  }
  return (
    <form action={action} className="card space-y-4">
      <ol className="list-decimal space-y-3 pl-5">
        <li>In your authenticator app, add an account and scan this picture.
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enrol.qr} alt="QR code to add AssetTap to your authenticator app" width={192} height={192} className="mt-2 rounded border border-slate-300 bg-white p-2" />
          <details className="mt-2 text-sm"><summary className="cursor-pointer">Can&apos;t scan? Type this key instead</summary>
            <code className="mt-1 block break-all rounded bg-slate-100 p-2" data-testid="mfa-secret">{enrol.secret}</code></details>
        </li>
        <li>Enter the 6-digit code your app now shows.</li>
      </ol>
      <input type="hidden" name="factorId" value={enrol.factorId} />
      <CodeField describedBy="mfa-error" />
      <p id="mfa-error" role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      <SubmitButton pendingText="Checking…">Finish set-up</SubmitButton>
    </form>
  );
}

export function MfaPanel({ mode }: { mode: "challenge" | "enrol" }) {
  return mode === "challenge" ? <Challenge /> : <Enrol />;
}
