"use client";
import { GuestNotice } from "@/components/GuestNotice";
import { useCallback, useEffect, useRef, useState } from "react";
import { SetupPin } from "@/components/SetupPin";
import { ShiftPicker, shiftChoiceValue } from "@/components/ShiftPicker";
import { SignInEntry, type Who } from "@/components/SignInEntry";
import { useIdleReset } from "@/components/useIdle";
import { formatInTimeZone, formatDuration, formatTimeOnly } from "@/lib/time";
import type { StaffActionResult } from "@/lib/staff-api";

type TapAction = "collect" | "return" | "offer_transfer" | "accept_transfer" | "decline_transfer" | "cancel_transfer";
const DONE_LABEL: Record<string, string> = {
  collect: "Collected", return: "Returned", offer_transfer: "Hand-over offered", accept_transfer: "Handed over to you",
  decline_transfer: "Hand-over declined", cancel_transfer: "Hand-over cancelled",
};
import { kioskAct, kioskDock, kioskHandover, kioskLookup, kioskSetup } from "@/app/kiosk/actions";
import { DOCK_CODE_MESSAGE, POLICY_LABEL, minutesPhrase, type DockReservation } from "@/lib/dock";

const IDLE_MS = 30_000;
const DONE_MS = 4_000;

export function KioskFlow({ facilityName, timezone, badgeSignin }: { facilityName: string; timezone: string; badgeSignin?: boolean }) {
  const [data, setData] = useState<StaffActionResult | null>(null);
  const [done, setDone] = useState<StaffActionResult | null>(null);
  const [shift, setShift] = useState<{ name: string; double: boolean }>({ name: "", double: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pinRef = useRef("");
  const whoRef = useRef<Who | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [handoverFor, setHandoverFor] = useState<string | null>(null);
  const [colleague, setColleague] = useState("");
  const [setupDone, setSetupDone] = useState(false);
  const [exitInfo, setExitInfo] = useState<StaffActionResult | null>(null);
  const [handoverNote, setHandoverNote] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const keys = useRef(new Map<string, string>());
  const session = useRef(0);   // bumped on every clear: late responses for an earlier person are dropped
  const heading = useRef<HTMLHeadingElement>(null);

  // "session clears": drop the PIN, the person's name and every item list from memory and from the screen.
  const clear = useCallback(() => {
    session.current += 1;
    pinRef.current = ""; whoRef.current = null; keys.current.clear();
    setData(null); setDone(null); setShift({ name: "", double: false }); setBusy(false); setSettingUp(false); setSetupDone(false); setHandoverFor(null); setColleague(""); setExitInfo(null); setHandoverNote("");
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

  const reservation: DockReservation | null = data?.reservation ?? null;
  const reservedUntil = reservation ? new Date(reservation.expires_at).getTime() : 0;
  useEffect(() => {
    if (!reservedUntil) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [reservedUntil]);
  const reservationSeconds = reservation ? Math.max(0, Math.ceil((reservedUntil - now) / 1000)) : 0;

  /** Ask for a phone, cancel the request, or run the end-of-shift check. A reservation is a short hold, never a checkout. */
  async function dockAct(action: "reserve_phone" | "cancel_reservation" | "smart_exit") {
    if (busy) return;
    const s = session.current;
    setBusy(true); setError(null);
    const key = keys.current.get(action) ?? crypto.randomUUID();
    keys.current.set(action, key);
    try {
      const r = await kioskDock({ ...whoRef.current, pin: pinRef.current, action, idempotencyKey: key });
      if (s !== session.current) return;
      if (r.code === "rate_limited" || r.code === "kiosk_invalid") { clear(); setError(r.message ?? null); return; }
      if (!r.ok) {
        keys.current.delete(action);
        setError(DOCK_CODE_MESSAGE[r.code ?? ""] ?? r.message ?? "That didn't work.");
        return;
      }
      if (action === "reserve_phone") { setNow(Date.now()); setData((d) => (d ? { ...d, reservation: r as unknown as DockReservation } : d)); }
      else if (action === "cancel_reservation") { keys.current.delete("reserve_phone"); keys.current.delete(action); setData((d) => (d ? { ...d, reservation: null } : d)); }
      else { keys.current.delete(action); setExitInfo(r); }
    } catch { if (s === session.current) setError("No connection. Tap again to retry. It won't be counted twice."); }
    finally { if (s === session.current) setBusy(false); }
  }

  /** Confirm one side of the shift handover. Signing in already checked the PIN; it is checked again here. */
  async function confirmHandover(side: "outgoing" | "incoming") {
    if (busy) return;
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await kioskHandover({ ...whoRef.current, pin: pinRef.current, side, note: handoverNote.trim() || undefined });
      if (s !== session.current) return;
      if (r.code === "rate_limited" || r.code === "kiosk_invalid") { clear(); setError(r.message ?? null); return; }
      if (!r.ok) { setError(r.message ?? "That didn't work."); return; }
      setHandoverNote("");
      setData((d) => (d && d.handover ? { ...d, handover: { ...d.handover, confirmed: [...d.handover.confirmed, side] } } : d));
    } catch { if (s === session.current) setError("No connection. Please try again."); }
    finally { if (s === session.current) setBusy(false); }
  }

  async function submitSignIn(who: Who, pin: string) {
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await kioskLookup(who, pin);
      if (s !== session.current) return;
      if (!r.ok) { setError(r.message ?? "That didn't work."); return; }
      pinRef.current = pin; whoRef.current = who; setData(r); setShift({ name: r.shift_options?.[0]?.name ?? "", double: false });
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
      const shiftChoice = action === "collect" && shift.name ? shiftChoiceValue(shift.name, shift.double) : undefined;
      const r = await kioskAct({ ...whoRef.current, pin: pinRef.current, assetId, action, idempotencyKey: key, toRef: colleague, shiftChoice });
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
          {done.action === "collect" && done.due_at && <p className="font-semibold">Please return it by {formatTimeOnly(done.due_at, done.timezone ?? timezone)}.</p>}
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

          {!!data.reminders?.length && (
            <section aria-labelledby="reminders" className="card border-2 border-amber-500 bg-amber-50">
              <h3 id="reminders" className="mb-2 text-lg font-bold">Please return soon</h3>
              <ul className="space-y-1">
                {data.reminders.map((r) => (
                  <li key={r.asset_id}><strong>{r.name}</strong> is {minutesPhrase(r.minutes_left)}{r.bay ? `. Put it back in ${r.bay.dock}, bay ${r.bay.bay_no}.` : "."}</li>
                ))}
              </ul>
            </section>
          )}

          {exitInfo && (
            <section role="status" aria-labelledby="exit" className="card space-y-2 border-2 border-brand-600">
              <h3 id="exit" className="text-lg font-bold">Before you go</h3>
              <p>{exitInfo.message}</p>
              {!!exitInfo.holding?.length && (
                <ul className="list-disc pl-5">
                  {exitInfo.holding.map((h) => (
                    <li key={h.asset_id}><strong>{h.name}</strong>{h.extension ? ` (ext ${h.extension})` : ""}{h.bay ? `, bay ${h.bay.bay_no} in ${h.bay.dock}` : ""}{h.state === "overdue" ? ", overdue" : ""}</li>
                  ))}
                </ul>
              )}
              <button className="btn btn-primary" onClick={clear}>{exitInfo.holding_count ? "I'll return it now" : "Finish"}</button>
            </section>
          )}

          {data.handover && (
            <section aria-labelledby="shift-handover" className="card space-y-3 border-2 border-brand-600">
              <h3 id="shift-handover" className="text-lg font-bold">Shift handover: {data.handover.outgoing_shift} to {data.handover.incoming_shift}</h3>
              {data.handover.confirmed.length >= 2 ? (
                <p role="status">Both sides have confirmed this handover. Thank you.</p>
              ) : (
                <>
                  <p>Confirm the handover once you have checked the equipment with your colleague.</p>
                  <label className="label" htmlFor="handover-note">Handover note (optional, no resident details)</label>
                  <textarea id="handover-note" className="field" rows={2} maxLength={500} value={handoverNote} onChange={(e) => setHandoverNote(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    {!data.handover.confirmed.includes("outgoing") && (
                      <button className="btn btn-primary" disabled={busy} onClick={() => confirmHandover("outgoing")}>I&apos;m finishing ({data.handover.outgoing_shift}): handing over</button>
                    )}
                    {!data.handover.confirmed.includes("incoming") && (
                      <button className="btn btn-primary" disabled={busy} onClick={() => confirmHandover("incoming")}>I&apos;m starting ({data.handover.incoming_shift}): taking over</button>
                    )}
                  </div>
                  {data.handover.confirmed.length === 1 && <p className="text-sm text-slate-700">The {data.handover.confirmed[0]} side is already confirmed.</p>}
                </>
              )}
            </section>
          )}

          {data.allocation_enabled && !data.return_only && (
            <section aria-labelledby="phone" className="card space-y-3 border-2 border-brand-600">
              <h3 id="phone" className="text-lg font-bold">Your phone</h3>
              {reservation && reservationSeconds > 0 ? (
                <div role="status" className="space-y-2">
                  <p className="text-xl font-extrabold">{reservation.asset.name}{reservation.asset.extension ? ` (ext ${reservation.asset.extension})` : ""}</p>
                  <p>{reservation.bay ? `Take it from ${reservation.bay.dock}, bay ${reservation.bay.bay_no}.` : "Collect it, then scan its label to confirm."} Held for you for <strong>{reservationSeconds} seconds</strong>. {POLICY_LABEL[reservation.policy] ?? ""}</p>
                  <p className="text-sm text-slate-700">Nothing is recorded until you pick it up and scan its label.</p>
                  <button className="btn btn-secondary" disabled={busy} onClick={() => dockAct("cancel_reservation")}>I don&apos;t need it</button>
                </div>
              ) : (
                <div className="space-y-2">
                  {reservation && <p className="text-slate-700">Your hold ended. Ask again if you still need a phone.</p>}
                  <button className="btn btn-primary h-16 w-full text-lg" disabled={busy || !!data.held?.length} onClick={() => dockAct("reserve_phone")}>Collect phone</button>
                  {!!data.held?.length && <p className="text-sm text-slate-700">Return what you hold first.</p>}
                </div>
              )}
            </section>
          )}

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
            {!!data.available?.length && !!data.shift_options?.length && (
              <div className="mb-3"><ShiftPicker options={data.shift_options} timezone={timezone} name={shift.name} double={shift.double} disabled={busy} onChange={(name, double) => setShift({ name, double })} /></div>
            )}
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
          {data.allocation_enabled && !exitInfo && (
            <div className="text-center"><button className="btn btn-secondary" disabled={busy} onClick={() => dockAct("smart_exit")}>I&apos;m leaving, check I have returned everything</button></div>
          )}
          <p className="text-center text-sm text-slate-500">This screen clears itself after 30 seconds without a tap.</p>
        </div>
      )}
    </div>
  );
}
