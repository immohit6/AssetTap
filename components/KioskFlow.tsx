"use client";
import { NO_SIGNAL_RETRY, withTimeout } from "@/lib/net-timeout";
import { GuestNotice } from "@/components/GuestNotice";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon, StaffConfirmation, StaffError, StaffHeading, staffPanel } from "@/components/StaffPresentation";
import { SetupPin } from "@/components/SetupPin";
import { ShiftPicker, shiftChoiceValue } from "@/components/ShiftPicker";
import { SignInEntry, type Who } from "@/components/SignInEntry";
import { useIdleReset } from "@/components/useIdle";
import { formatDuration } from "@/lib/time";
import { firstName } from "@/lib/first-name";
import { TaskNotice } from "@/components/TaskNotice";
import { summariseTasks, type TaskCounts } from "@/lib/task-summary";
import { kioskTasksList } from "@/app/kiosk/tasks/actions";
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

function EquipmentTile({ name, detail, action, disabled, pending, onClick }: {
  name: string;
  detail?: string;
  action: "Collect" | "Return";
  disabled: boolean;
  pending: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="group flex min-h-24 w-full items-center justify-between gap-4 rounded-3xl border-2 border-brand-line bg-white px-5 py-4 text-left shadow-[0_14px_32px_-24px_rgba(18,43,69,.6)] transition-colors enabled:hover:border-brand-outline disabled:opacity-60"
      disabled={disabled}
      aria-busy={pending || undefined}
      onClick={onClick}
    >
      <span className="min-w-0">
        <span className="block wrap-anywhere text-2xl leading-tight font-extrabold text-brand-900">{name}</span>
        {detail && <span className="mt-1 block wrap-anywhere text-base text-slate-700">{detail}</span>}
      </span>
      <span className={`inline-flex shrink-0 items-center gap-2 rounded-2xl px-5 py-3.5 text-xl font-bold ${action === "Return" ? "bg-brand-700 text-white" : "bg-brand-900 text-white"}`}>
        {pending ? "Working…" : action}
        <Icon name="arrow" className="size-5" />
      </span>
    </button>
  );
}

export function KioskFlow({ facilityName, timezone, badgeSignin, tasks: initialTasks = null }: { facilityName: string; timezone: string; badgeSignin?: boolean; tasks?: TaskCounts | null }) {
  const [taskCounts, setTaskCounts] = useState<TaskCounts | null>(initialTasks);
  const [data, setData] = useState<StaffActionResult | null>(null);
  // The tablet stays on all day, so refresh the count once someone is signed in. Never blocks, never shown as an error.
  const hasSession = !!data;
  useEffect(() => {
    if (!hasSession) return;
    let live = true;
    kioskTasksList().then((list) => { if (live) setTaskCounts(summariseTasks(list)); }).catch(() => undefined);
    return () => { live = false; };
  }, [hasSession]);
  const [done, setDone] = useState<StaffActionResult | null>(null);
  const [shift, setShift] = useState<{ name: string; double: boolean }>({ name: "", double: false });
  const [busy, setBusy] = useState(false);
  const [pendingTile, setPendingTile] = useState<string | null>(null);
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
    setData(null); setDone(null); setShift({ name: "", double: false }); setBusy(false); setSettingUp(false); setSetupDone(false); setHandoverFor(null); setColleague(""); setExitInfo(null); setHandoverNote(""); setPendingTile(null); setError(null);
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
      const r = await withTimeout(kioskDock({ ...whoRef.current, pin: pinRef.current, action, idempotencyKey: key }));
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
    } catch { if (s === session.current) setError(NO_SIGNAL_RETRY); }
    finally { if (s === session.current) setBusy(false); }
  }

  /** Confirm one side of the shift handover. Signing in already checked the PIN; it is checked again here. */
  async function confirmHandover(side: "outgoing" | "incoming") {
    if (busy) return;
    const s = session.current;
    setBusy(true); setError(null);
    try {
      const r = await withTimeout(kioskHandover({ ...whoRef.current, pin: pinRef.current, side, note: handoverNote.trim() || undefined }));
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
      const r = await withTimeout(kioskLookup(who, pin));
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
      const r = await withTimeout(kioskSetup(v));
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
    setPendingTile(k);
    const key = keys.current.get(k) ?? crypto.randomUUID();
    keys.current.set(k, key);
    try {
      const shiftChoice = action === "collect" && shift.name ? shiftChoiceValue(shift.name, shift.double) : undefined;
      const r = await withTimeout(kioskAct({ ...whoRef.current, pin: pinRef.current, assetId, action, idempotencyKey: key, toRef: colleague, shiftChoice }));
      if (s !== session.current) return;
      keys.current.delete(k);
      if (r.ok) { pinRef.current = ""; whoRef.current = null; setData(null); setDone(r); }
      else if (r.code === "rate_limited" || r.code === "kiosk_invalid") { clear(); setError(r.message ?? null); }
      else {
        setError(r.message ?? "That didn't work.");
        const again = await kioskLookup(whoRef.current, pinRef.current).catch(() => null);
        if (s === session.current && again?.ok) {
          setData(again);
          setShift((previous) => {
            const options = again.shift_options ?? [];
            const selected = options.find((option) => option.name === previous.name);
            return { name: selected?.name ?? options[0]?.name ?? "", double: previous.double && !!selected?.double_until };
          });
        }
      }
    } catch { if (s === session.current) setError(NO_SIGNAL_RETRY); }
    finally { if (s === session.current) { setBusy(false); setPendingTile(null); } }
  }

  return (
    <div className={`mx-auto w-full px-4 pt-6 pb-4 sm:pt-8 ${data ? "max-w-4xl sm:px-7" : "max-w-md"}`}>
      <StaffHeading facility={facilityName} title="Shared tablet" tablet />

      {secondsLeft !== null && (
        <p role="status" className="mb-4 rounded-2xl bg-amber-100 p-3 text-center text-lg font-semibold text-amber-950">
          This screen will clear in {secondsLeft} seconds. Touch it to keep going.
        </p>
      )}

      {!data && !done && !settingUp && (
        <div className={staffPanel}>
          <SignInEntry badgeEnabled={badgeSignin} onSubmit={submitSignIn} onSetup={() => { setError(null); setSettingUp(true); }} disabled={busy} error={error} keypad />
        </div>
      )}
      {!data && !done && settingUp && (
        <div className={staffPanel}>
          <SetupPin disabled={busy} error={error} done={setupDone} onBack={() => { setSettingUp(false); setSetupDone(false); setError(null); }} onSubmit={submitSetup} />
        </div>
      )}

      {done && (
        <StaffConfirmation action={DONE_LABEL[done.action ?? ""] ?? "Done"} asset={done.asset?.name}
          at={done.at} dueAt={done.action === "collect" ? done.due_at : undefined} timezone={done.timezone ?? timezone}
          heading={heading} onDone={clear}>
          {done.action === "offer_transfer" && done.transfer?.other_name && <p>Offered to <strong>{done.transfer.other_name}</strong>. It stays yours until they accept.</p>}
        </StaffConfirmation>
      )}

      {data && (
        <div className="space-y-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 ref={heading} tabIndex={-1} className="min-w-0 wrap-anywhere text-4xl font-extrabold tracking-tight outline-none">Hi {firstName(data.staff_name)}</h2>
            <button className="btn btn-secondary min-h-14! rounded-2xl! px-8! text-lg! font-bold!" onClick={clear}>Finish</button>
          </div>
          <GuestNotice returnOnly={data.return_only} expiresAt={data.access_expires_at} timezone={timezone} />
          <TaskNotice counts={taskCounts} href="/kiosk/tasks" large />
          <StaffError message={error} />
          <p role="status" className="sr-only">{busy ? "Waiting for confirmation…" : ""}</p>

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

          <section aria-labelledby="held" className="rounded-[28px] bg-brand-50 p-4 ring-1 ring-brand-line sm:p-6">
            <h3 id="held" className="mb-4 text-2xl font-extrabold">Items you hold</h3>
            {data.held?.length ? (
              <ul className="grid gap-4 md:grid-cols-2">
                {data.held.map((a) => (
                  <li key={a.id} className="space-y-2 only:col-span-full">
                    <EquipmentTile name={a.name} detail={`Out for ${formatDuration(a.checked_out_at)}`}
                      action="Return" disabled={busy} pending={pendingTile === `return:${a.id}`} onClick={() => tap(a.id, "return")} />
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
                      <button className="btn btn-secondary w-full rounded-xl!" disabled={busy} onClick={() => { setError(null); setColleague(""); setHandoverFor(a.id); }}>Hand over {a.name} to a colleague</button>
                    ))}
                  </li>
                ))}
              </ul>
            ) : <p className="rounded-2xl border-2 border-dashed border-brand-outline px-5 py-4 text-lg text-slate-700">You are not holding anything.</p>}
          </section>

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
                  <button className="btn btn-primary min-h-16! w-full rounded-2xl! text-xl! font-bold!" disabled={busy || !!data.held?.length} onClick={() => dockAct("reserve_phone")}>Collect phone</button>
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

          <section aria-labelledby="avail" className="rounded-[28px] bg-white p-4 shadow-[0_24px_56px_-32px_rgba(18,43,69,.55)] ring-1 ring-brand-line sm:p-6">
            <h3 id="avail" className="mb-4 text-2xl font-extrabold">Available</h3>
            {!!data.available?.length && !!data.shift_options?.length && (
              <div className="mb-3"><ShiftPicker options={data.shift_options} timezone={timezone} name={shift.name} double={shift.double} disabled={busy} onChange={(name, double) => setShift({ name, double })} /></div>
            )}
            {data.available?.length ? (
              <ul className="grid gap-4 md:grid-cols-2">
                {data.available.map((a) => (
                  <li key={a.id} className="only:col-span-full">
                    <EquipmentTile name={a.name} detail={a.category} action="Collect"
                      disabled={busy} pending={pendingTile === `collect:${a.id}`} onClick={() => tap(a.id, "collect")} />
                  </li>
                ))}
              </ul>
            ) : <p className="rounded-2xl border-2 border-dashed border-brand-outline px-5 py-4 text-lg text-slate-700">Nothing is available right now.</p>}
          </section>
          {data.allocation_enabled && !exitInfo && (
            <div className="text-center"><button className="btn btn-secondary min-h-14! rounded-2xl! text-lg!" disabled={busy} onClick={() => dockAct("smart_exit")}>I&apos;m leaving, check I have returned everything</button></div>
          )}
          <p className="text-center text-base text-slate-700">This screen clears after 30 seconds of inactivity.</p>
        </div>
      )}
    </div>
  );
}
