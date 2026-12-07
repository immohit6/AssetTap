import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { HandoverChart, type BoardAsset } from "@/components/HandoverChart";
import { confirmHandoverAction, handoverSettingsAction } from "@/app/manage/actions";
import { getManagerContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shift handover" };

type Confirmation = { side: "outgoing" | "incoming"; name: string; note: string | null; at: string; on_tablet: boolean; snapshot: Record<string, number> };
type Board = {
  generated_at: string;
  timezone: string;
  settings: { reminder_minutes: number; escalate_minutes: number };
  shifts: { name: string; starts_at: string; ends_at: string }[];
  selected: { name: string; starts_at: string; ends_at: string; status: "running" | "ended" | "upcoming"; collected: number; returned: number; still_out: number } | null;
  assets: BoardAsset[];
  handover: { id: string | null; outgoing_shift: string; incoming_shift: string; change_at: string; outgoing_ends_at: string; can_confirm: boolean;
              confirmations: Confirmation[]; reminded: boolean; escalated: boolean } | null;
  history: { id: string; outgoing_shift: string; incoming_shift: string; change_at: string; confirmations: Confirmation[]; escalated: boolean }[];
};

const SIDE = { outgoing: "Outgoing (finishing)", incoming: "Incoming (starting)" } as const;

function Progress({ label, value, max, tone }: { label: string; value: number; max: number; tone: string }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between text-sm"><span>{label}</span><span className="font-semibold">{value} of {max}</span></div>
      <div className="mt-1 h-3 w-full rounded-full bg-slate-200" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
        <div className={`h-3 rounded-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default async function HandoverPage({ searchParams }: { searchParams: Promise<{ shift?: string; ok?: string; error?: string }> }) {
  const { supabase, can, facility } = await getManagerContext();
  if (!can("view")) redirect("/manage");
  const sp = await searchParams;
  const shift = typeof sp.shift === "string" && sp.shift.length <= 40 ? sp.shift : null;
  const { data, error } = await supabase.rpc("handover_board", { p_facility: facility.id, p_shift: shift });
  if (error || !data) return <p role="alert" className="card border-red-300 text-red-800">The handover dashboard couldn&apos;t be loaded. Please refresh.</p>;
  const b = data as unknown as Board;
  const tz = b.timezone;
  const now = Date.parse(b.generated_at);
  const t = (iso: string) => formatInTimeZone(iso, tz);
  const h = b.handover;
  const done = new Set(h?.confirmations.map((c) => c.side) ?? []);
  const changeMs = h ? Date.parse(h.change_at) : 0;
  const lateBy = h ? Math.floor((now - changeMs) / 60_000) : 0;
  const overdueHandover = h && done.size < 2 && lateBy >= b.settings.escalate_minutes;
  const soon = h && done.size < 2 && now < changeMs && changeMs - now <= b.settings.reminder_minutes * 60_000;
  const counts = (k: string) => b.assets.filter((a) => a.state === k).length;

  return (
    <>
      <AutoRefresh />
      <h1 className="mb-1 text-2xl font-bold">Shift handover</h1>
      <p className="mb-4 text-slate-700">Equipment by shift, live. Both nurses confirm the handover, on the shared tablet or here. Updated {t(b.generated_at)}.</p>
      <Flash ok={sp.ok} error={sp.error} />

      {b.shifts.length === 0 ? (
        <p className="card">No shifts are set up yet. Add AM, PM and Night times under <Link className="underline" href="/manage/settings">Settings</Link>.</p>
      ) : (
        <nav aria-label="Choose a shift" className="mb-4 flex flex-wrap gap-2">
          {b.shifts.map((s) => {
            const active = b.selected?.name === s.name;
            return (
              <Link key={s.name} href={`/manage/handover?shift=${encodeURIComponent(s.name)}`} aria-current={active ? "page" : undefined}
                className={`btn min-h-11 ${active ? "btn-primary" : "btn-secondary"}`}>
                {s.name} <span className="ml-1 text-sm opacity-80">{s.starts_at}–{s.ends_at}</span>
              </Link>
            );
          })}
        </nav>
      )}

      {overdueHandover && (
        <div role="alert" className="card mb-4 border-2 border-red-500 bg-red-50">
          <p className="font-semibold">The {h!.outgoing_shift} to {h!.incoming_shift} handover is {lateBy} minutes past the change and not confirmed by both sides.</p>
          <p className="text-sm">{h!.escalated ? "Managers have been alerted." : "Managers will be alerted by email when the next scheduled check runs."}</p>
        </div>
      )}
      {soon && (
        <div role="status" className="card mb-4 border-2 border-amber-500 bg-amber-50">
          <p className="font-semibold">Handover from {h!.outgoing_shift} to {h!.incoming_shift} at {t(h!.change_at)}.</p>
          <p className="text-sm">Remind staff to return what they no longer need and to confirm the handover on the tablet.</p>
        </div>
      )}

      {b.selected && (
        <section aria-labelledby="sel" className="mb-6">
          <h2 id="sel" className="mb-2 text-lg font-semibold">
            {b.selected.name} shift: {t(b.selected.starts_at)} to {t(b.selected.ends_at)}{" "}
            <Badge tone={b.selected.status === "running" ? "success" : "neutral"}>{b.selected.status === "running" ? "Running now" : b.selected.status === "ended" ? "Ended" : "Upcoming"}</Badge>
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="card grid gap-3">
              <Progress label="Collected this shift and returned" value={b.selected.returned} max={b.selected.collected} tone="bg-emerald-600" />
              <Progress label="Items available now" value={counts("available")} max={b.assets.length} tone="bg-blue-600" />
            </div>
            <ul className="grid grid-cols-2 gap-2">
              <li className="card py-2"><span className="text-2xl font-bold">{b.selected.still_out}</span> <span className="text-slate-700">still out with this shift</span></li>
              <li className="card py-2"><span className="text-2xl font-bold">{counts("overdue")}</span> <span className="text-slate-700">overdue</span></li>
              <li className="card py-2"><span className="text-2xl font-bold">{counts("faulty")}</span> <span className="text-slate-700">faulty</span></li>
              <li className="card py-2"><span className="text-2xl font-bold">{counts("missing")}</span> <span className="text-slate-700">missing</span></li>
            </ul>
          </div>
        </section>
      )}

      <section aria-labelledby="chart" className="mb-6">
        <h2 id="chart" className="mb-2 text-lg font-semibold">All equipment</h2>
        <p className="mb-2 text-sm text-slate-700">Choose a slice or a group to see the items in it.</p>
        <HandoverChart assets={b.assets} timeZone={tz} />
      </section>

      {h && (
        <section aria-labelledby="ho" className="mb-6">
          <h2 id="ho" className="mb-2 text-lg font-semibold">Handover: {h.outgoing_shift} to {h.incoming_shift} at {t(h.change_at)}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["outgoing", "incoming"] as const).map((side) => {
              const c = h.confirmations.find((x) => x.side === side);
              return (
                <div key={side} className={`card border-2 ${c ? "border-emerald-500" : "border-slate-200"}`}>
                  <h3 className="font-semibold">{SIDE[side]}: {side === "outgoing" ? h.outgoing_shift : h.incoming_shift}</h3>
                  {c ? (
                    <>
                      <p><Badge tone="success">Confirmed</Badge> by {c.name} at {t(c.at)}{c.on_tablet ? " on the tablet" : ""}</p>
                      {c.note && <p className="mt-1 whitespace-pre-wrap text-sm">Note: {c.note}</p>}
                      <p className="mt-1 text-sm text-slate-600">At that moment: {c.snapshot.out ?? 0} out, {c.snapshot.overdue ?? 0} overdue, {c.snapshot.available ?? 0} available.</p>
                    </>
                  ) : h.can_confirm ? (
                    <form action={confirmHandoverAction} className="mt-2 grid gap-2">
                      <input type="hidden" name="side" value={side} />
                      {shift && <input type="hidden" name="shift" value={shift} />}
                      <label className="grid gap-1 text-sm">
                        <span>Handover note (optional)</span>
                        <textarea name="note" maxLength={500} rows={3} className="input" placeholder="For example: phone 3 needs charging" />
                      </label>
                      <p className="text-xs text-slate-600">Do not write resident names or health details.</p>
                      <SubmitButton pendingText="Confirming…">Confirm {side === "outgoing" ? "I am handing over" : "I am taking over"}</SubmitButton>
                    </form>
                  ) : (
                    <p className="text-slate-700">{now < changeMs ? "Can be confirmed from an hour before the change." : "Not confirmed."}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section aria-labelledby="hist" className="mb-6">
        <h2 id="hist" className="mb-2 text-lg font-semibold">Handover history</h2>
        {b.history.length === 0 ? <p className="card text-slate-700">No handovers recorded yet.</p> : (
          <ul className="grid gap-2">
            {b.history.map((x) => (
              <li key={x.id} className="card">
                <p className="font-semibold">{x.outgoing_shift} to {x.incoming_shift}, {t(x.change_at)}{" "}
                  {x.confirmations.length === 2 ? <Badge tone="success">Both confirmed</Badge> : <Badge tone="warning">{x.confirmations.length} of 2 confirmed</Badge>}
                  {x.escalated && <> <Badge tone="danger">Escalated</Badge></>}
                </p>
                {x.confirmations.map((c) => (
                  <p key={c.side} className="text-sm">{SIDE[c.side]}: {c.name}, {t(c.at)}{c.note ? `: "${c.note}"` : ""}</p>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>

      {can("manage_shifts") && (
        <section aria-labelledby="hs" className="card mb-6">
          <h2 id="hs" className="mb-2 text-lg font-semibold">Reminders and escalation</h2>
          <form action={handoverSettingsAction} className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm"><span>Remind managers (minutes before the change)</span>
              <input name="reminder" type="number" min={0} max={240} defaultValue={b.settings.reminder_minutes} className="input w-32" /></label>
            <label className="grid gap-1 text-sm"><span>Escalate if not confirmed (minutes after)</span>
              <input name="escalate" type="number" min={5} max={480} defaultValue={b.settings.escalate_minutes} className="input w-32" /></label>
            <SubmitButton>Save</SubmitButton>
          </form>
          <p className="mt-2 text-sm text-slate-700">Emails go to owners, administrators and facility managers when facility alerts are switched on (Settings). Shift times are under <Link className="underline" href="/manage/settings">Settings</Link>.</p>
        </section>
      )}
    </>
  );
}
