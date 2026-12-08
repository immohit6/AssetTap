"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CredentialEntry } from "@/components/CredentialEntry";
import { focusStaffHeading, StaffConfirmation, StaffFeedback, StaffHeader } from "@/components/StaffPresentation";
import { useIdleReset } from "@/components/useIdle";
import { formatInTimeZone, formatDuration } from "@/lib/time";
import type { StaffActionResult } from "@/lib/staff-api";
import { kioskAct, kioskLookup } from "@/app/kiosk/actions";

const IDLE_MS = 30_000;
const DONE_MS = 4_000;

function EquipmentTile({ name, detail, action, busy, pending, onClick }: {
  name: string;
  detail?: string;
  action: "Collect" | "Return";
  busy: boolean;
  pending: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={busy}
      aria-busy={pending}
      onClick={onClick}
      className="group flex h-full min-h-20 w-full items-center justify-between gap-3 rounded-2xl border border-[#d7e1d9] bg-white px-4 py-3 text-left shadow-sm hover:border-brand-600 hover:bg-brand-50 disabled:cursor-not-allowed motion-safe:transition motion-safe:active:scale-[.99] sm:px-5"
    >
      <span className="min-w-0">
        <span className="block break-words text-lg leading-tight font-bold text-[#123a33]">{name}</span>
        {detail && <span className="mt-1 block break-words text-sm text-slate-600">{detail}</span>}
      </span>
      <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${action === "Return" ? "bg-brand-700 text-white" : "bg-brand-50 text-brand-900 group-hover:bg-brand-100"}`}>
        {pending ? "Working…" : action}<span aria-hidden="true" className="size-1.5 rotate-45 border-t-2 border-r-2 border-current" />
      </span>
    </button>
  );
}

export function KioskFlow({ facilityName, timezone }: { facilityName: string; timezone: string }) {
  const [data, setData] = useState<StaffActionResult | null>(null);
  const [done, setDone] = useState<StaffActionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pinRef = useRef("");
  const keys = useRef(new Map<string, string>());

  // "session clears": drop the PIN, the person's name and every item list from memory and from the screen.
  const clear = useCallback(() => {
    pinRef.current = ""; keys.current.clear();
    setData(null); setDone(null); setBusy(false);
    setPendingKey(null); setError(null);
  }, []);

  useIdleReset(IDLE_MS, clear, data !== null || done !== null);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(clear, DONE_MS);
    return () => clearTimeout(t);
  }, [done, clear]);

  async function submitPin(pin: string) {
    setBusy(true); setError(null);
    try {
      const r = await kioskLookup(pin);
      if (!r.ok) { setError(r.message ?? "That didn't work."); return; }
      pinRef.current = pin; setData(r);
    } catch { setError("No connection. Please try again."); }
    finally { setBusy(false); }
  }

  async function tap(assetId: string, action: "collect" | "return") {
    if (busy) return;
    setBusy(true); setError(null);
    const k = `${action}:${assetId}`;
    setPendingKey(k);
    const key = keys.current.get(k) ?? crypto.randomUUID();
    keys.current.set(k, key);
    try {
      const r = await kioskAct({ pin: pinRef.current, assetId, action, idempotencyKey: key });
      keys.current.delete(k);
      if (r.ok) { pinRef.current = ""; setData(null); setDone(r); }
      else if (r.code === "rate_limited" || r.code === "kiosk_invalid") { clear(); setError(r.message ?? null); }
      else { setError(r.message ?? "That didn't work."); const again = await kioskLookup(pinRef.current).catch(() => null); if (again?.ok) setData(again); }
    } catch { setError("No connection. Tap again to retry. It won't be counted twice."); }
    finally { setBusy(false); setPendingKey(null); }
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pt-5 pb-10 sm:px-6 sm:pt-8">
      <div className={data ? "" : "mx-auto max-w-md"}>
        <StaffHeader facility={facilityName} title="Shared tablet" mode="tablet" />
      </div>

      {!data && !done && <CredentialEntry onSubmit={submitPin} disabled={busy} error={error} keypad />}

      {done && (
        <StaffConfirmation
          action={done.action === "collect" ? "Collected" : "Returned"}
          asset={done.asset?.name}
          time={done.at ? formatInTimeZone(done.at, done.timezone ?? timezone) : undefined}
          onDone={clear}
        />
      )}

      {data && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 ref={focusStaffHeading} tabIndex={-1} className="min-w-0 break-words text-2xl font-bold tracking-tight text-[#123a33]">
              {data.staff_name ? `Hi, ${data.staff_name}` : "Choose equipment"}
            </h2>
            <button type="button" className="btn btn-secondary rounded-xl!" disabled={busy} onClick={clear}>Finish</button>
          </div>
          <StaffFeedback error={!busy}>{busy ? "Updating equipment…" : error}</StaffFeedback>

          <section aria-labelledby="held" className="rounded-3xl border border-[#d7e1d9] bg-[#edf6ee] p-4 sm:p-5">
            <h3 id="held" className="mb-3 text-lg font-bold text-[#123a33]">Items you hold{data.held?.length ? ` (${data.held.length})` : ""}</h3>
            {data.held?.length ? (
              <ul className="grid gap-3 md:grid-cols-2">
                {data.held.map((asset) => (
                  <li key={asset.id} className="only:col-span-full">
                    <EquipmentTile name={asset.name} detail={`Out for ${formatDuration(asset.checked_out_at)}`}
                      action="Return" busy={busy} pending={pendingKey === `return:${asset.id}`}
                      onClick={() => tap(asset.id, "return")} />
                  </li>
                ))}
              </ul>
            ) : <p className="rounded-2xl border border-dashed border-[#becfc5] px-4 py-4 text-sm text-slate-700">You aren&apos;t holding any equipment.</p>}
          </section>

          <section aria-labelledby="avail" className="rounded-3xl border border-[#d7e1d9] bg-[#f9faf6] p-4 sm:p-5">
            <h3 id="avail" className="mb-3 text-lg font-bold text-[#123a33]">Available{data.available?.length ? ` (${data.available.length})` : ""}</h3>
            {data.available?.length ? (
              <ul className="grid gap-3 md:grid-cols-2">
                {data.available.map((asset) => (
                  <li key={asset.id} className="only:col-span-full">
                    <EquipmentTile name={asset.name} detail={asset.category}
                      action="Collect" busy={busy} pending={pendingKey === `collect:${asset.id}`}
                      onClick={() => tap(asset.id, "collect")} />
                  </li>
                ))}
              </ul>
            ) : <p className="rounded-2xl border border-dashed border-[#becfc5] px-4 py-4 text-sm text-slate-700">No equipment is available right now.</p>}
          </section>
          <p className="text-center text-sm text-slate-600">This screen clears after 30 seconds of inactivity.</p>
        </div>
      )}
    </div>
  );
}
