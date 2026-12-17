"use client";
import { useState } from "react";
import { FieldInput, type Answers } from "@/components/InspectionFlow";
import { Icon, StaffError, staffPrimary, staffSecondary } from "@/components/StaffPresentation";
import { visibleFields, type Definition } from "@/lib/forms";
import type { TaskActResult, TaskInfo } from "@/lib/staff-api";

type Act = (raw: { employeeRef: string; pin: string; occurrenceId: string; action: "claim" | "release" | "complete"; answers?: Answers; note?: string }) => Promise<TaskActResult>;
const time = (iso: string, tz: string) => new Intl.DateTimeFormat("en-AU", { timeZone: tz, hour: "numeric", minute: "2-digit", weekday: "short" }).format(new Date(iso));

/** The staff task list. One screen: pick a task, enter Employee ID and PIN, claim or finish it. The place (tablet or label) is decided by the server. */
export function TaskFlow({ initial, timezone, act, reload }: { initial: TaskInfo[]; timezone: string; act: Act; reload: () => Promise<TaskInfo[]> }) {
  const [tasks, setTasks] = useState(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [ref, setRef] = useState(""); const [pin, setPin] = useState("");
  const [answers, setAnswers] = useState<Answers>({}); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [message, setMessage] = useState<string | null>(null);
  const task = tasks.find((t) => t.id === open) ?? null;
  const def = task?.definition as Definition | null | undefined;
  const shown = def ? visibleFields(def, answers) : [];

  async function run(action: "claim" | "release" | "complete") {
    if (!task || busy) return;
    setBusy(true); setError(null); setMessage(null);
    const payload: Answers = {};
    if (action === "complete") for (const f of shown) { const v = answers[f.key]; if (v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0)) payload[f.key] = v; }
    setPin("");
    try {
      const r = await act({ employeeRef: ref, pin, occurrenceId: task.id, action, answers: action === "complete" ? payload : undefined, note: action === "complete" ? note.trim() || undefined : undefined });
      if (!r.ok) {
        setError(r.message ?? "Something went wrong. Please try again.");
        if (r.code === "task_claimed" || r.code === "task_closed") setTasks(await reload().catch(() => tasks));
        return;
      }
      setMessage(r.completed || r.already ? (r.late ? "Done. Recorded as late. Thank you." : "Done. Thank you.") : r.claimed ? "You have this task. Finish it within 2 hours." : "Released.");
      if (action !== "claim") { setOpen(null); setRef(""); setAnswers({}); setNote(""); }
      const updated = await reload().catch(() => null);
      if (updated) setTasks(updated);
      else setMessage((confirmed) => `${confirmed} Refresh the page to see the latest tasks.`);
    } catch {
      setError("We couldn't confirm the update. Check your connection, enter your PIN and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 space-y-4">
      {message && <p role="status" className="flex items-start gap-3 rounded-2xl bg-brand-100 px-4 py-4 text-lg font-bold text-brand-900"><Icon name="check" className="mt-0.5 size-6 shrink-0" /><span>{message}</span></p>}
      {tasks.length === 0 && <p className="rounded-[28px] bg-white px-5 py-10 text-center text-xl font-semibold text-slate-800 ring-1 ring-brand-line">No tasks to do right now.</p>}
      <ul className="space-y-3">
        {tasks.map((t) => (
          <li key={t.id} className="rounded-[28px] bg-white p-3 shadow-[0_24px_56px_-32px_rgba(18,43,69,.55)] ring-1 ring-brand-line sm:p-4">
            <button type="button" onClick={() => { setOpen(open === t.id ? null : t.id); setError(null); setMessage(null); setAnswers({}); setRef(""); setPin(""); setNote(""); }}
              disabled={busy} aria-expanded={open === t.id} className="min-h-20 w-full rounded-2xl px-3 py-2 text-left">
              <span className="block text-xl font-bold text-brand-900">{t.title}</span>
              <span className={`mt-0.5 block text-base font-semibold ${t.overdue ? "text-red-800" : "text-slate-700"}`}>Due {time(t.due_at, timezone)}{t.overdue ? " (overdue)" : ""}{t.claimed ? " · someone is doing this" : ""}</span>
            </button>
            {open === t.id && (
              <form className="mt-3 space-y-4 border-t border-brand-line px-1 pt-4" onSubmit={(e) => { e.preventDefault(); void run("complete"); }}>
                {shown.map((f) => <FieldInput key={f.key} f={f} value={answers[f.key]} onChange={(v) => setAnswers((a) => ({ ...a, [f.key]: v }))} />)}
                <div><label htmlFor={`note-${t.id}`} className="label">Note (optional)</label><input id={`note-${t.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className="field" /></div>
                <div><label htmlFor={`ref-${t.id}`} className="label">Employee ID</label><input id={`ref-${t.id}`} value={ref} onChange={(e) => setRef(e.target.value)} autoComplete="off" autoCapitalize="none" className="field" /></div>
                <div><label htmlFor={`pin-${t.id}`} className="label">PIN</label><input id={`pin-${t.id}`} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" type="password" autoComplete="off" className="field" /></div>
                <StaffError message={error} />
                <div className="grid gap-2">
                  <button type="submit" disabled={busy} className={staffPrimary}>{busy ? "Saving…" : "Mark done"}</button>
                  <div className="grid gap-2 min-[340px]:grid-cols-2">
                    <button type="button" disabled={busy} onClick={() => void run("claim")} className={staffSecondary}>I&apos;m doing this</button>
                    <button type="button" disabled={busy} onClick={() => void run("release")} className={staffSecondary}>Release</button>
                  </div>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
