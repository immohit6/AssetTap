"use client";
import { GuestNotice } from "@/components/GuestNotice";
import { useCallback, useEffect, useRef, useState } from "react";
import { SetupPin } from "@/components/SetupPin";
import { SignInEntry, type Who } from "@/components/SignInEntry";
import { useIdleReset } from "@/components/useIdle";
import { formatInTimeZone, formatDuration } from "@/lib/time";
import type { StaffActionResult } from "@/lib/staff-api";

type TapAction = "collect" | "return" | "offer_transfer" | "accept_transfer" | "decline_transfer" | "cancel_transfer";
const DONE_LABEL: Record<string, string> = {
  collect: "Collected", return: "Returned", offer_transfer: "Hand-over offered", accept_transfer: "Handed over to you",
  decline_transfer: "Hand-over declined", cancel_transfer: "Hand-over cancelled",
};
import { kioskAct, kioskLookup, kioskSetup } from "@/app/kiosk/actions";

const IDLE_MS = 30_000;
const DONE_MS = 4_000;

export function KioskFlow({ facilityName, timezone, badgeSignin }: { facilityName: string; timezone: string; badgeSignin?: boolean }) {
  const [data, setData] = useState<StaffActionResult | null>(null);
  const [done, setDone] = useState<StaffActionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pinRef = useRef("");
  const whoRef = useRef<Who | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [handoverFor, setHandoverFor] = useState<string | null>(null);
  const [colleague, setColleague] = useState("");
  const [setupDone, setSetupDone] = useState(false);
  const keys = useRef(new Map<string, string>());
  const session = useRef(0);   // bumped on every clear: late responses for an earlier person are dropped
  const heading = useRef<HTMLHeadingElement>(null);

  // "session clears": drop the PIN, the person's name and every item list from memory and from the screen.
  const clear = useCallback(() => {
    session.current += 1;
    pinRef.current = ""; whoRef.current = null; keys.current.clear();
    setData(null); setDone(null); setBusy(false); setSettingUp(false); setSetupDone(false); setHandoverFor(null); setColleague("");
  }, []);

  const signedIn = data !== null || done !== null;
  const secondsLeft = useIdleReset(IDLE_MS, clear, signedIn || settingUp, 10_000);
  const showingDone = done !== null;
  useEffect(() => { if (signedIn) heading.current?.focus(); }, [signedIn, showingDone]);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(clear, DONE_MS);
    return () => clearTimeout(t);
  }, [done, clear]);

  async function submitSignIn(who: Who, pin: string) {
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await kioskLookup(who, pin);
      if (s !== session.current) return;
      if (!r.ok) { setError(r.message ?? "That didn't work."); return; }
      pinRef.current = pin; whoRef.current = who; setData(r);
    } catch { if (s === session.current) setError("No connection. Please try again."); }
    finally { if (s === session.current) setBusy(false); }
  }

  async function submitSetup(v: { employeeRef: string; setupCode: string; pin: string }) {
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await kioskSetup(v);
      if (s !== session.current) return;
      if (r.ok) setSetupDone(true); else setError(r.message ?? "That didn't work.");
    } catch { if (s === session.current) setError("No connection. Please try again."); }
    finally { if (s === session.current) setBusy(false); }
  }

  async function tap(assetId: string, action: TapAction, colleague?: string) {
    if (busy) return;
    const s = session.current;
    setBusy(true); setError(null);
    const k = `${action}:${assetId}`;
    const key = keys.current.get(k) ?? crypto.randomUUID();
    keys.current.set(k, key);
    try {
      const r = await kioskAct({ ...whoRef.current, pin: pinRef.current, assetId, action, idempotencyKey: key, toRef: colleague });
      if (s !== session.current) return;
      keys.current.delete(k);
      if (r.ok) { pinRef.current = ""; whoRef.current = null; setData(null); setDone(r); }
      else if (r.code === "rate_limited" || r.code === "kiosk_invalid") { clear(); setError(r.message ?? null); }
      else {
        setError(r.message ?? "That didn't work.");
        const again = await kioskLookup(whoRef.current, pinRef.current).catch(() => null);
        if (s === session.current && again?.ok) setData(again);
      }
    } catch { if (s === session.current) setError("No connection. Tap again to retry. It won't be counted twice."); }
    finally { if (s === session.current) setBusy(false); }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <header className="mb-6 text-center">
        <p className="text-sm font-medium text-slate-600">{facilityName}</p>
        <h1 className="text-3xl font-extrabold text-brand-900">Shared tablet</h1>
      </header>

      {secondsLeft !== null && (
        <p role="status" className="mb-3 rounded-lg bg-amber-100 p-2 text-center text-sm font-medium text-amber-900">
          This screen will clear in {secondsLeft} seconds. Touch it to keep going.
        </p>
      )}

      {!data && !done && !settingUp && <SignInEntry badgeEnabled={badgeSignin} onSubmit={submitSignIn} onSetup={() => { setError(null); setSettingUp(true); }} disabled={busy} error={error} intro="Sign in to start" />}
      {!data && !done && settingUp && <SetupPin disabled={busy} error={error} done={setupDone} onBack={() => { setSettingUp(false); setSetupDone(false); setError(null); }} onSubmit={submitSetup} />}

      {done && (
        <section role="status" className="card mx-auto max-w-md space-y-2 text-center">
          <p className="text-5xl" aria-hidden>✓</p>
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">{DONE_LABEL[done.action ?? "return"] ?? "Done"}</h2>
          <p className="text-lg">{done.asset?.name}</p>
          {done.action === "offer_transfer" && done.transfer?.other_name && <p>Offered to <strong>{done.transfer.other_name}</strong>. It stays yours until they accept.</p>}
          <p className="text-slate-600">{done.at ? formatInTimeZone(done.at, done.timezone ?? timezone) : ""}</p>
          <button className="btn btn-primary mt-3" onClick={clear}>Done</button>
        </section>
      )}

      {data && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">Hi {data.staff_name}</h2>
            <GuestNotice returnOnly={data.return_only} expiresAt={data.access_expires_at} timezone={timezone} />
            <button className="btn btn-secondary" onClick={clear}>Finish</button>
          </div>
          <p aria-live="assertive" className="min-h-6 font-medium text-red-700">{error ?? ""}</p>

          {!!data.incoming?.length && (
            <section aria-labelledby="incoming" className="card border-2 border-brand-600">
              <h3 id="incoming" className="mb-2 text-lg font-bold">Handed to you</h3>
              <ul className="space-y-3">
                {data.incoming.map((t) => (
                  <li key={t.transfer_id} className="space-y-2">
                    <p><strong>{t.from_name}</strong> wants to hand you <strong>{t.name}</strong>.</p>
                    <div className="flex flex-wrap gap-2">
                      <button className="btn btn-primary" disabled={busy} onClick={() => tap(t.asset_id, "accept_transfer")}>Accept {t.name}</button>
                      <button className="btn btn-secondary" disabled={busy} onClick={() => tap(t.asset_id, "decline_transfer")}>No thanks</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!!data.outgoing?.length && (
            <section aria-labelledby="outgoing" className="card">
              <h3 id="outgoing" className="mb-2 text-lg font-bold">Waiting for a colleague</h3>
              <ul className="space-y-2">
                {data.outgoing.map((t) => (
                  <li key={t.transfer_id} className="flex flex-wrap items-center justify-between gap-2">
                    <span><strong>{t.name}</strong> offered to {t.to_name}</span>
                    <button className="btn btn-secondary min-h-10" disabled={busy} onClick={() => tap(t.asset_id, "cancel_transfer")}>Cancel</button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="held">
            <h3 id="held" className="mb-2 text-lg font-bold">Items you hold <span className="font-normal text-slate-600">(tap to return)</span></h3>
            {data.held?.length ? (
              <ul className="grid gap-3 sm:grid-cols-2">
                {data.held.map((a) => (
                  <li key={a.id} className="space-y-2">
                    <button className="btn btn-primary h-20 w-full flex-col" disabled={busy} onClick={() => tap(a.id, "return")}>
                      <span className="text-lg">{a.name}</span>
                      <span className="text-sm font-normal opacity-90">Out for {formatDuration(a.checked_out_at)}</span>
                    </button>
                    {!data.outgoing?.some((o) => o.asset_id === a.id) && (handoverFor === a.id ? (
                      <form className="card space-y-2" onSubmit={(e) => { e.preventDefault(); if (colleague.trim()) void tap(a.id, "offer_transfer", colleague.trim()); }}>
                        <label className="label" htmlFor={`to-${a.id}`}>Colleague&apos;s Employee ID</label>
                        <input id={`to-${a.id}`} className="field" required maxLength={60} value={colleague} onChange={(e) => setColleague(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus />
                        <div className="flex gap-2">
                          <button className="btn btn-primary" disabled={busy || !colleague.trim()}>Offer {a.name}</button>
                          <button type="button" className="btn btn-secondary" onClick={() => { setHandoverFor(null); setColleague(""); }}>Back</button>
                        </div>
                      </form>
                    ) : (
                      <button className="btn btn-secondary w-full min-h-10" disabled={busy} onClick={() => { setError(null); setColleague(""); setHandoverFor(a.id); }}>Hand over {a.name} to a colleague</button>
                    ))}
                  </li>
                ))}
              </ul>
            ) : <p className="card text-slate-600">You are not holding anything.</p>}
          </section>

          <section aria-labelledby="avail">
            <h3 id="avail" className="mb-2 text-lg font-bold">Available <span className="font-normal text-slate-600">(tap to collect)</span></h3>
            {data.available?.length ? (
              <ul className="grid gap-3 sm:grid-cols-2">
                {data.available.map((a) => (
                  <li key={a.id}>
                    <button className="btn btn-secondary h-20 w-full flex-col border-2 border-brand-600" disabled={busy} onClick={() => tap(a.id, "collect")}>
                      <span className="text-lg">{a.name}</span>
                      {a.category && <span className="text-sm font-normal text-slate-600">{a.category}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="card text-slate-600">Nothing is available right now.</p>}
          </section>
          <p className="text-center text-sm text-slate-500">This screen clears itself after 30 seconds without a tap.</p>
        </div>
      )}
    </div>
  );
}
