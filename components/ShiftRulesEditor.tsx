"use client";

import { useRef, useState, type FormEvent } from "react";
import { useFormStatus } from "react-dom";
import { saveRulesAction, saveShiftPolicyAction } from "@/app/manage/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Badge, Button, Card, Field } from "@/components/ui";
import {
  analyseShiftSchedule, clockLabel, durationText, hasShiftInput, MINUTES_PER_DAY,
  SHIFT_SLOTS, SUGGESTED_SHIFTS, supportsTimeInput, type ShiftTimes,
} from "./shift-schedule";

type DueRule = "hours" | "end_of_shift";
type Schedule = ReturnType<typeof analyseShiftSchedule>;

interface Rules {
  dueRule: DueRule;
  hours: number;
  grace: number;
  shifts: ShiftTimes[];
}

const TRACKS = ["bg-brand-600", "bg-sky-700", "bg-indigo-700", "bg-violet-700"];
const asDraft = (shifts: readonly ShiftTimes[], firstId = 0) => shifts.map((shift, index) => ({ ...shift, id: firstId + index }));
const inRange = (value: string, min: number, max: number) =>
  value.trim() !== "" && Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;

export function ShiftRulesEditor({ saved, canEdit, timezone }: { saved: Rules; canEdit: boolean; timezone: string }) {
  const [shifts, setShifts] = useState(() => asDraft(saved.shifts));
  const [dueRule, setDueRule] = useState(saved.dueRule);
  const [hours, setHours] = useState(String(saved.hours));
  const [grace, setGrace] = useState(String(saved.grace));
  const [showProblems, setShowProblems] = useState(false);
  const [suggested, setSuggested] = useState(false);
  const nextId = useRef(saved.shifts.length);
  const addButton = useRef<HTMLButtonElement>(null);
  const problemsRef = useRef<HTMLDivElement>(null);

  const tooMany = saved.shifts.length > SHIFT_SLOTS;
  const incompatibleTimes = saved.shifts.some(shift => !supportsTimeInput(shift.start) || !supportsTimeInput(shift.end));
  const editable = canEdit && !tooMany && !incompatibleTimes;
  const schedule = analyseShiftSchedule(shifts);
  const changedShifts = JSON.stringify(shifts.filter(hasShiftInput).map(({ name, start, end }) => ({ name: name.trim(), start, end }))) !== JSON.stringify(saved.shifts);
  const dirty = changedShifts || dueRule !== saved.dueRule || hours !== String(saved.hours) || grace !== String(saved.grace);
  const hoursProblem = dueRule === "hours" && !inRange(hours, 1, 720) ? "Enter whole hours from 1 to 720." : undefined;
  const graceProblem = inRange(grace, 0, 1440) ? undefined : "Enter whole minutes from 0 to 1440.";
  const needsShift = dueRule === "end_of_shift" && !shifts.some(hasShiftInput);
  const invalidRows = schedule.problems.some(problem => Object.keys(problem).length > 0);
  const invalid = Boolean(hoursProblem || graceProblem || needsShift || invalidRows || schedule.hasThreeAtOnce || schedule.hasLongOverlap);

  function updateShift(id: number, field: keyof ShiftTimes, value: string) {
    setShifts(current => current.map(shift => shift.id === id ? { ...shift, [field]: value } : shift));
  }

  function replaceShifts(next: readonly ShiftTimes[]) {
    setShifts(asDraft(next, nextId.current));
    nextId.current += next.length;
  }

  function addShift() {
    const id = nextId.current++;
    setShifts(current => [...current, { id, name: "", start: "", end: "" }]);
    requestAnimationFrame(() => document.getElementById(`shift-${id}-name`)?.focus());
  }

  function removeShift(id: number) {
    setShifts(current => current.filter(shift => shift.id !== id));
    requestAnimationFrame(() => addButton.current?.focus());
  }

  function discardChanges() {
    replaceShifts(saved.shifts);
    setDueRule(saved.dueRule);
    setHours(String(saved.hours));
    setGrace(String(saved.grace));
    setShowProblems(false);
    setSuggested(false);
  }

  function checkBeforeSave(event: FormEvent<HTMLFormElement>) {
    if (!editable || !dirty) {
      event.preventDefault();
      return;
    }
    if (invalid) {
      event.preventDefault();
      setShowProblems(true);
      requestAnimationFrame(() => problemsRef.current?.focus());
    }
  }

  return (
    <Card className="overflow-hidden p-0!">
      <header className="border-b border-brand-100 bg-brand-50 px-4 py-5 sm:px-6">
        <h2 className="text-xl font-bold text-brand-900">Shift and return rules</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-700">Set when equipment is due back and give teams time to hand over. Save changes to apply them to new collections.</p>
      </header>
      <form action={saveRulesAction} noValidate onSubmit={checkBeforeSave} className="space-y-6 p-4 sm:p-6">
        {!canEdit && <Alert tone="info">Your role can see these rules.</Alert>}
        {canEdit && tooMany && <Alert tone="warning" title="This schedule has more than four saved shifts">
          Review your saved times below. Contact support to edit these rules while preserving every shift.
        </Alert>}
        {canEdit && !tooMany && incompatibleTimes && <Alert tone="warning" title="A saved time needs support">
          Review the saved time below. Contact support to change it safely.
        </Alert>}
        {showProblems && invalid && (
          <div ref={problemsRef} tabIndex={-1} className="rounded-lg">
            <Alert tone="danger" title="Review the highlighted settings">Correct the shift or return rules to save your changes.</Alert>
          </div>
        )}

        <RulesFields disabled={!editable}>
          <fieldset>
            <legend className="mb-2 font-semibold text-slate-900">When equipment is due back</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${dueRule === "end_of_shift" ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-white"}`}>
                <input type="radio" name="dueRule" value="end_of_shift" checked={dueRule === "end_of_shift"} onChange={() => setDueRule("end_of_shift")} className="mt-1 size-4 shrink-0 accent-brand-700" />
                <span><strong className="block text-brand-900">End of the assigned shift</strong><span className="mt-0.5 block text-sm text-slate-700">Use the facility’s shift times. The collection policy sets what happens outside a shift.</span></span>
              </label>
              <label className={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${dueRule === "hours" ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-white"}`}>
                <input type="radio" name="dueRule" value="hours" checked={dueRule === "hours"} onChange={() => setDueRule("hours")} className="mt-1 size-4 shrink-0 accent-brand-700" />
                <span><strong className="block text-brand-900">Set hours after collection</strong><span className="mt-0.5 block text-sm text-slate-700">Use the same allowance for every shift.</span></span>
              </label>
            </div>
          </fieldset>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {dueRule === "hours" && <Field label="Hours after collection" required error={showProblems ? hoursProblem : undefined}>
              {props => <input {...props} name="hours" type="number" min={1} max={720} required inputMode="numeric" value={hours} onChange={event => setHours(event.target.value)} className="field" />}
            </Field>}
            <Field label="Overdue grace period (minutes)" hint="Set to 0 to flag equipment as soon as it is due." required error={showProblems ? graceProblem : undefined}>
              {props => <input {...props} name="grace" type="number" min={0} max={1440} required inputMode="numeric" value={grace} onChange={event => setGrace(event.target.value)} className="field" />}
            </Field>
          </div>
        </RulesFields>

        <section aria-labelledby="shift-times-title" className="border-t border-slate-200 pt-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 id="shift-times-title" className="text-lg font-semibold text-slate-900">Daily shifts</h3>
              <p className="mt-1 text-sm text-slate-700">Times are local to {timezone}. Set an earlier end time for an overnight shift.</p>
            </div>
            {editable && (
              <RulesFields>
                <Button variant="secondary" onClick={() => { replaceShifts(SUGGESTED_SHIFTS); setSuggested(true); }}>
                  {shifts.some(hasShiftInput) ? "Use suggested times" : "Load suggested shifts"}
                </Button>
              </RulesFields>
            )}
          </div>
          {editable && (
            <p className="mb-3 text-sm text-slate-700">
              {suggested ? "Suggested times are in your draft. Review them against your facility’s schedule before saving." : "Suggested AM, PM and Night times give teams 15 minutes to hand over. Adjust them to suit your facility."}
            </p>
          )}
          {showProblems && needsShift && <Alert tone="danger" className="mb-3">Add at least one shift to use end-of-shift return times.</Alert>}
          {shifts.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 px-4 py-5 text-sm text-slate-700">No shifts configured.</p>}
          <RulesFields disabled={!editable}>
            <div className="grid gap-3 sm:grid-cols-2">
              {shifts.map((shift, index) => {
                const times = schedule.shifts.find(item => item.index === index);
                const problems = showProblems ? schedule.problems[index] : undefined;
                const key = `shift-${shift.id}`;
                return (
                  <div key={shift.id} role="group" aria-labelledby={`${key}-heading`} className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 id={`${key}-heading`} className="min-w-0 font-semibold wrap-anywhere text-brand-900">{shift.name.trim() || `Shift ${index + 1}`}</h4>
                      {times && <Badge>{durationText(times.duration)}{times.overnight ? " · Overnight" : ""}</Badge>}
                    </div>
                    {editable ? (
                      <>
                        <div>
                          <label htmlFor={`${key}-name`} className="label">Shift name</label>
                          <input id={`${key}-name`} name={`name${index}`} maxLength={40} value={shift.name} onChange={event => updateShift(shift.id, "name", event.target.value)}
                            aria-invalid={Boolean(problems?.name) || undefined} aria-describedby={problems?.name ? `${key}-name-error` : undefined} className="field" />
                          {problems?.name && <p id={`${key}-name-error`} className="mt-1 text-sm text-red-800">{problems.name}</p>}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <Field label="Starts" error={problems?.start}>
                            {props => <input {...props} name={`start${index}`} type="time" step={shift.start.length > 5 ? "any" : undefined} value={shift.start} onChange={event => updateShift(shift.id, "start", event.target.value)} className="field min-w-0" />}
                          </Field>
                          <Field label="Ends" error={problems?.end}>
                            {props => <input {...props} name={`end${index}`} type="time" step={shift.end.length > 5 ? "any" : undefined} value={shift.end} onChange={event => updateShift(shift.id, "end", event.target.value)} className="field min-w-0" />}
                          </Field>
                        </div>
                        <Button variant="secondary" aria-label={`Remove ${shift.name.trim() || `shift ${index + 1}`}`} onClick={() => removeShift(shift.id)}>Remove</Button>
                      </>
                    ) : (
                      <dl className="grid grid-cols-2 gap-2 text-sm">
                        <div><dt className="text-slate-700">Starts</dt><dd className="font-medium tabular-nums">{shift.start}</dd></div>
                        <div><dt className="text-slate-700">Ends</dt><dd className="font-medium tabular-nums">{shift.end}</dd></div>
                      </dl>
                    )}
                  </div>
                );
              })}
            </div>
            {editable && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button type="button" className="btn btn-secondary" ref={addButton} disabled={shifts.length >= SHIFT_SLOTS} onClick={addShift}>Add a shift</button>
                <span className="text-sm text-slate-700">{shifts.length} of {SHIFT_SLOTS} shift slots</span>
              </div>
            )}
          </RulesFields>
        </section>

        <SchedulePreview schedule={schedule} shifts={shifts} shiftBased={dueRule === "end_of_shift"} />

        {editable && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <p role="status" className={`text-sm font-semibold ${dirty ? "text-amber-900" : "text-slate-600"}`}>{dirty ? "Unsaved changes" : "Showing saved rules"}</p>
            <div className="flex flex-wrap gap-2">
              {dirty && <RulesFields><Button variant="secondary" onClick={discardChanges}>Discard changes</Button></RulesFields>}
              <RulesFields disabled={!dirty}><SubmitButton pendingText="Saving rules…" className="btn btn-primary disabled:bg-slate-100! disabled:text-slate-700! disabled:opacity-100!">Save rules</SubmitButton></RulesFields>
            </div>
          </div>
        )}
      </form>
    </Card>
  );
}

export function ShiftCollectionPolicy({ initialEarly, initialPolicy, hours, canEdit }: {
  initialEarly: number; initialPolicy: "block" | "fixed_hours"; hours: number; canEdit: boolean;
}) {
  const [early, setEarly] = useState(String(initialEarly));
  const [policy, setPolicy] = useState(initialPolicy);
  const dirty = early !== String(initialEarly) || policy !== initialPolicy;

  return (
    <Card title="Shift collection policy" className="mt-6">
      <p className="mb-4 text-sm text-slate-700">These rules apply when equipment is due at the end of a shift.</p>
      <form action={saveShiftPolicyAction}>
        <RulesFields disabled={!canEdit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Early collection (minutes)" hint="Allow collection up to 60 minutes before a shift starts." required>
              {props => <input {...props} className="field" name="early" type="number" min={0} max={60} step={1} required inputMode="numeric" value={early} onChange={event => setEarly(event.target.value)} />}
            </Field>
            <Field label="When no shift is available">
              {props => <select {...props} className="field" name="outOfShift" value={policy} onChange={event => setPolicy(event.target.value === "block" ? "block" : "fixed_hours")}>
                <option value="block">Refuse collection</option>
                <option value="fixed_hours">Use the saved fixed hours ({hours} h)</option>
              </select>}
            </Field>
          </div>
          {canEdit && <div className="mt-4 flex flex-wrap items-center gap-3">
            <SubmitButton pendingText="Saving policy…">Save collection policy</SubmitButton>
            <p role="status" className="text-sm font-semibold text-slate-700">{dirty ? "Unsaved policy changes" : "Showing saved policy"}</p>
          </div>}
        </RulesFields>
      </form>
    </Card>
  );
}

function RulesFields({ disabled = false, children }: { disabled?: boolean; children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <fieldset disabled={disabled || pending} className="min-w-0">{children}</fieldset>;
}

function SchedulePreview({ schedule, shifts, shiftBased }: { schedule: Schedule; shifts: readonly ShiftTimes[]; shiftBased: boolean }) {
  if (schedule.shifts.length === 0) return null;
  const conflict = schedule.hasThreeAtOnce || schedule.hasLongOverlap;
  return (
    <section aria-labelledby="shift-timetable-title" className="space-y-4 rounded-xl border border-brand-100 bg-brand-50 px-3 py-4 sm:px-4">
      <div>
        <h3 id="shift-timetable-title" className="font-semibold text-brand-900">24-hour timetable</h3>
        <p className="mt-1 text-sm text-slate-700">Preview of local clock times. Overnight shifts continue after midnight.</p>
      </div>
      <div aria-hidden="true">
        <div className="grid grid-cols-5 text-xs font-medium tabular-nums text-slate-700">
          <span>00:00</span><span className="text-center">06:00</span><span className="text-center">12:00</span><span className="text-center">18:00</span><span className="text-right">24:00</span>
        </div>
      </div>
      <ul role="list" className="space-y-2.5">
        {schedule.shifts.map(shift => (
          <li key={shift.index}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
              <strong className="min-w-0 wrap-anywhere text-brand-900">{shift.name}</strong>
              <span className="tabular-nums text-slate-700">{shifts[shift.index]?.start}–{shifts[shift.index]?.end}{shift.overnight ? " next day" : ""}</span>
            </div>
            <div aria-hidden="true" className="relative h-2.5 overflow-hidden rounded-full bg-slate-200">
              {shift.segments.map(segment => (
                <span key={segment.start} className={`absolute top-0 h-full rounded-full ${TRACKS[shift.index % TRACKS.length]}`}
                  style={{ left: `${segment.start / MINUTES_PER_DAY * 100}%`, width: `${(segment.end - segment.start) / MINUTES_PER_DAY * 100}%` }} />
              ))}
            </div>
          </li>
        ))}
      </ul>
      {conflict && (
        <Alert tone="danger" title="Review handover overlap">
          {schedule.hasThreeAtOnce && <p>At most two shifts can run at the same time.</p>}
          {schedule.hasLongOverlap && <p>Keep overlap to 2 hours or less between any pair of shifts.</p>}
        </Alert>
      )}
      <div className="border-t border-brand-100 pt-3">
        <h4 className="font-semibold text-brand-900">Handover overlap</h4>
        {schedule.overlaps.length ? (
          <ul role="list" className="mt-2 space-y-2">
            {schedule.overlaps.map(({ first, second, minutes, segments }) => (
              <li key={`${first.index}-${second.index}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-brand-100 bg-white px-3 py-2 text-sm">
                <span className="min-w-0 wrap-anywhere"><strong>{first.name} and {second.name}</strong><span className="ml-2 tabular-nums text-slate-700">{segments.map(segment => `${clockLabel(segment.start)}–${clockLabel(segment.end)}`).join(", ")}</span></span>
                <Badge tone={minutes > 120 ? "danger" : "neutral"}>{durationText(minutes)}</Badge>
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-sm text-slate-700">No shifts overlap.</p>}
        {shiftBased && (
          <p className="mt-3 text-sm leading-6 text-slate-700">
            Staff choose from the shifts available at collection. The early-collection allowance may make an upcoming shift available before it starts.
          </p>
        )}
      </div>
      {shiftBased && !conflict && schedule.doubles.length > 0 && (
        <details className="rounded-lg border border-brand-100 bg-white px-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-brand-900">Double-shift return times</summary>
          <p className="pb-2 text-sm text-slate-700">When a double shift is offered, the return time follows the end of the next shift.</p>
          <ul role="list" className="space-y-1 pb-3 text-sm">
            {schedule.doubles.map(({ first, next, endsFollowingDay }) => (
              <li key={first.index} className="wrap-anywhere"><strong>{first.name} and {next.name}</strong> · due at {shifts[next.index]?.end}{endsFollowingDay ? " next day" : ""}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
