"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Icon, staffPanel, staffPrimary, staffSecondary, StaffError } from "@/components/StaffPresentation";
import {
  passkeyListAction, passkeyRegisterOptionsAction, passkeyRegisterVerifyAction, passkeyRevokeAction,
} from "@/app/a/[token]/passkey-actions";
import { createPasskey, type BrowserResult } from "@/lib/passkey-browser";
import { formatInTimeZone } from "@/lib/time";

type Passkey = Extract<Awaited<ReturnType<typeof passkeyListAction>>, { ok: true }>["passkeys"][number];
export type PasskeyAccess = { passkeySession: string } | { employeeRef: string; pin: string };
type Failure = { code: string; message: string };

export function passkeyPromptMessage(reason: Extract<BrowserResult<unknown>, { ok: false }>["reason"]) {
  switch (reason) {
    case "cancelled": return "You can try again or use your Employee ID and PIN.";
    case "already_added": return "This phone already has a passkey.";
    case "unsupported": return "Use your Employee ID and PIN on this device.";
    case "failed": return "That didn’t work. Use your Employee ID and PIN instead.";
  }
}

export function StaffPasskeys({ token, timezone, access, offer, busy, setBusy, onDismiss, onExpired, onPinSignIn, onUnsupported }: {
  token: string;
  timezone: string;
  access: PasskeyAccess;
  offer: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onDismiss: () => void;
  onExpired: () => void;
  onPinSignIn: () => void;
  onUnsupported: () => void;
}) {
  const [showList, setShowList] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [label, setLabel] = useState("");
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [confirm, setConfirm] = useState<Passkey | "all" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [operation, setOperation] = useState<"list" | "add" | "remove" | null>(null);
  const inputId = useId();
  const listId = useId();
  const confirmHeading = useRef<HTMLParagraphElement>(null);
  const listToggle = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { if (confirm) confirmHeading.current?.focus(); }, [confirm]);

  function reportFailure({ code, message: detail }: Failure) {
    if (code === "session_expired") {
      onExpired();
      return;
    }
    setError(code === "too_many_passkeys" ? `${detail} Open My passkeys to remove one before trying again.` : detail);
  }

  async function perform(kind: NonNullable<typeof operation>, task: () => Promise<void>) {
    if (busy) return;
    setOperation(kind); setBusy(true); setMessage(""); setError("");
    try {
      await task();
    } catch {
      if (mounted.current) setError("Couldn’t connect. Check your signal and try again.");
    } finally {
      if (mounted.current) { setBusy(false); setOperation(null); }
    }
  }

  async function add() {
    if (!("employeeRef" in access)) return;
    await perform("add", async () => {
      const options = await passkeyRegisterOptionsAction({ token, ...access });
      if (!mounted.current) return;
      if (!options.ok) { reportFailure(options); return; }
      const prompt = await createPasskey(options.options);
      if (!mounted.current) return;
      if (!prompt.ok) {
        if (prompt.reason === "unsupported") { setBusy(false); onUnsupported(); }
        else if (prompt.reason === "cancelled" || prompt.reason === "already_added") setMessage(passkeyPromptMessage(prompt.reason));
        else setError(passkeyPromptMessage(prompt.reason));
        return;
      }
      const result = await passkeyRegisterVerifyAction({ token, challengeId: options.challengeId, response: prompt.response, label: label.trim() || undefined });
      if (!mounted.current) return;
      if (!result.ok) { reportFailure(result); return; }
      setMessage("Passkey added. Next time you scan a label, you can use your phone’s passkey.");
      setShowAdd(false); setLabel(""); onDismiss();
      if (passkeys) setPasskeys([{ ...result.passkey, last_used_at: null }, ...passkeys]);
      feedback.current?.focus();
    });
  }

  async function load() {
    await perform("list", async () => {
      const result = await passkeyListAction({ token, ...access });
      if (!mounted.current) return;
      if (!result.ok) { reportFailure(result); return; }
      setPasskeys(result.passkeys);
    });
  }

  async function remove(target: NonNullable<typeof confirm>) {
    await perform("remove", async () => {
      const result = await passkeyRevokeAction({ token, ...access, passkeyId: target === "all" ? undefined : target.id });
      if (!mounted.current) return;
      if (!result.ok) { reportFailure(result); return; }
      setPasskeys((items) => target === "all" ? [] : (items ?? []).filter(({ id }) => id !== target.id));
      setConfirm(null);
      setMessage(result.revoked === 0 ? "There were no matching passkeys to remove." : result.revoked === 1 ? "Passkey removed." : "Passkeys removed.");
      feedback.current?.focus();
    });
  }

  return (
    <section aria-label="Passkeys" className={`mt-4 ${staffPanel}`}>
      {(offer || showAdd) && (
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <h2 className="flex items-center gap-3 text-2xl font-extrabold tracking-tight text-brand-900"><Icon name="key" className="size-7" />Sign in faster next time</h2>
          <p className="text-lg text-slate-800">Add a passkey to use your fingerprint, face or screen lock. Your fingerprint or face stays on your phone. Asset Tap never sees it.</p>
          <details>
            <summary className="min-h-14 cursor-pointer content-center text-lg font-semibold text-brand-700">Name this phone (optional)</summary>
            <label htmlFor={inputId} className="label">Phone name</label>
            <input id={inputId} className="field" maxLength={40} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="My phone" disabled={busy} />
          </details>
          <button className={staffPrimary} disabled={busy}>{operation === "add" ? "Waiting for your phone…" : "Add a passkey"}</button>
          <button type="button" className={staffSecondary} disabled={busy} onClick={() => {
            setShowAdd(false); setLabel(""); setError(""); setMessage(""); onDismiss(); listToggle.current?.focus();
          }}>{offer ? "No thanks" : "Cancel setup"}</button>
        </form>
      )}
      <div ref={feedback} tabIndex={-1} role="status" className="empty:hidden rounded-2xl bg-brand-100 px-4 py-3 text-lg font-semibold text-brand-900">{message}</div>
      <StaffError message={error} />
      <button type="button" ref={listToggle} className={staffSecondary} disabled={busy} aria-controls={listId} aria-expanded={showList}
        onClick={() => { setShowList(!showList); setConfirm(null); if (!showList) void load(); }}>
        My passkeys
      </button>
      <div id={listId} hidden={!showList} className="space-y-3">
        <p className="text-lg text-slate-800">Lost your phone? Remove its passkey here.</p>
        {operation === "list" && <p role="status" className="text-lg text-slate-800">Loading your passkeys…</p>}
        {operation !== "list" && passkeys === null && <button type="button" className={staffSecondary} onClick={() => void load()} disabled={busy}>Try loading again</button>}
        {passkeys?.length === 0 && <p className="text-lg text-slate-800">You haven’t added any passkeys.</p>}
        {!!passkeys?.length && (
          <ul className="grid gap-2">
            {passkeys.map((item) => (
              <li key={item.id} className="space-y-3 rounded-2xl border-2 border-brand-line p-4">
                <p className="wrap-anywhere text-xl font-bold">{item.label}</p>
                <dl className="text-base text-slate-800">
                  <div><dt className="inline">Added </dt><dd className="inline"><time dateTime={item.created_at}>{formatInTimeZone(item.created_at, timezone)}</time></dd></div>
                  <div><dt className="inline">Last used </dt><dd className="inline">{item.last_used_at ? <time dateTime={item.last_used_at}>{formatInTimeZone(item.last_used_at, timezone)}</time> : "Never"}</dd></div>
                </dl>
                <button type="button" className={staffSecondary} disabled={busy} onClick={() => setConfirm(item)}>Remove<span className="sr-only"> {item.label}</span></button>
              </li>
            ))}
          </ul>
        )}
        {(passkeys?.length ?? 0) > 1 && <button type="button" className={staffSecondary} disabled={busy} onClick={() => setConfirm("all")}>Remove all passkeys</button>}
        {confirm && (
          <div className="space-y-3 rounded-2xl border-2 border-red-300 bg-red-50 p-4">
            <p ref={confirmHeading} tabIndex={-1} className="wrap-anywhere text-xl font-bold">{confirm === "all" ? "Remove all your passkeys?" : `Remove the passkey for ${confirm.label}?`}</p>
            <p className="text-lg text-slate-800">You can still sign in with your Employee ID and PIN.</p>
            <button type="button" className="btn btn-danger min-h-16! w-full rounded-2xl! text-xl! font-bold!" disabled={busy} onClick={() => void remove(confirm)}>{operation === "remove" ? "Removing…" : "Confirm removal"}</button>
            <button type="button" className={staffSecondary} disabled={busy} onClick={() => { setConfirm(null); listToggle.current?.focus(); }}>Keep passkeys</button>
          </div>
        )}
        {"employeeRef" in access && !offer && !showAdd && <button type="button" className={staffSecondary} disabled={busy} onClick={() => { setShowAdd(true); setError(""); }}>Set up another passkey</button>}
      </div>
      {"passkeySession" in access && <button type="button" className={staffSecondary} disabled={busy} onClick={onPinSignIn}>Sign in with Employee ID and PIN</button>}
    </section>
  );
}
