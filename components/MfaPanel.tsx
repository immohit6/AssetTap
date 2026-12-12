"use client";
import { useActionState, useState, useTransition } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { challengeAction, confirmEnrolAction, requestRecoveryAction, snoozeMfaAction, startEnrolAction, type MfaState } from "@/app/mfa/actions";

export type MfaMode = "challenge" | "enrol" | "intro" | "mandatory";

function CodeField({ describedBy }: { describedBy?: string }) {
  return (
    <div>
      <label htmlFor="code" className="label">6-digit code</label>
      <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 \-]*" maxLength={10} required
        aria-describedby={describedBy} className="field text-center text-2xl tracking-widest" />
    </div>
  );
}

function Challenge({ next, prompt }: { next: string; prompt?: string }) {
  const [state, action] = useActionState(challengeAction, {} as MfaState);
  return (
    <form action={action} className="card space-y-4">
      <input type="hidden" name="next" value={next} />
      <p>{prompt ?? "Open your authenticator app and enter the 6-digit code for Asset Tap."}</p>
      <CodeField describedBy="mfa-error" />
      <p id="mfa-error" role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      <SubmitButton pendingText="Checking…">Continue</SubmitButton>
    </form>
  );
}

export function RecoveryRequest() {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(requestRecoveryAction, {} as MfaState);
  return (
    <section className="card mt-4 space-y-3" aria-labelledby="recovery-title">
      <h2 id="recovery-title" className="font-semibold">Unable to access your authenticator?</h2>
      <p className="text-slate-700">Contact your service administrator to reset your multi-factor authentication.</p>
      {state.message ? <p role="status" className="rounded-lg bg-brand-50 p-3 font-medium text-brand-900">{state.message}</p> : !open ? (
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>Ask for a reset</button>
      ) : (
        <form action={action} className="space-y-3">
          <div>
            <label htmlFor="reason" className="label">What happened?</label>
            <textarea id="reason" name="reason" required minLength={5} maxLength={500} rows={3} className="field" placeholder="e.g. I got a new phone and the app didn't move across" />
          </div>
          <div>
            <label htmlFor="phone" className="label">Phone to call you back on (optional)</label>
            <input id="phone" name="phone" type="tel" autoComplete="tel" maxLength={40} className="field" />
            <p className="mt-1 text-sm text-slate-600">For your security we confirm who you are before resetting anything. We never reset just because of an email.</p>
          </div>
          <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
          <SubmitButton pendingText="Sending…">Send request</SubmitButton>
        </form>
      )}
    </section>
  );
}

function Enrol({ next, mandatory }: { next: string; mandatory: boolean }) {
  const [started, setStarted] = useState<MfaState>({});
  const [pending, start] = useTransition();
  const [state, action] = useActionState(confirmEnrolAction, {} as MfaState);
  const enrol = started.enrol;
  if (!enrol) {
    return (
      <div className="card space-y-4">
        <p>{mandatory
          ? "Two-step sign-in is required for this account. You will need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password."
          : "You will need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password."}</p>
        <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{started.error ?? ""}</p>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => start(async () => setStarted(await startEnrolAction()))}>
          {pending ? "Starting…" : "Set up authenticator app"}
        </button>
      </div>
    );
  }
  return (
    <form action={action} className="card space-y-4">
      <input type="hidden" name="next" value={next} />
      <ol className="list-decimal space-y-3 pl-5">
        <li>In your authenticator app, add an account and scan this picture.
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enrol.qr} alt="QR code to add Asset Tap to your authenticator app" width={192} height={192} className="mt-2 rounded border border-slate-300 bg-white p-2" />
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

/** The optional-security introduction for customer managers: "Set up now" or "Set up later". */
function Intro({ next }: { next: string }) {
  const [now, setNow] = useState(false);
  if (now) return <Enrol next={next} mandatory={false} />;
  return (
    <div className="card space-y-4">
      <p className="text-lg font-semibold">Protect your account with two-step sign-in</p>
      <ul className="list-disc space-y-1 pl-5 text-slate-700">
        <li>Stops someone who learns your password from getting in.</li>
        <li>Takes about a minute with a free authenticator app on your phone.</li>
        <li>You enter a 6-digit code from the app when you log in.</li>
      </ul>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn btn-primary" onClick={() => setNow(true)}>Set up now</button>
        <form action={snoozeMfaAction}><SubmitButton pendingText="One moment…" className="btn btn-secondary">Set up later</SubmitButton></form>
      </div>
      <p className="text-sm text-slate-600">You can turn it on any time from Account settings, Security.</p>
    </div>
  );
}

export function MfaPanel({ mode, next = "/manage", prompt }: { mode: MfaMode; next?: string; prompt?: string }) {
  if (mode === "challenge") return <Challenge next={next} prompt={prompt} />;
  if (mode === "intro") return <Intro next={next} />;
  return <Enrol next={next} mandatory={mode === "mandatory"} />;
}
