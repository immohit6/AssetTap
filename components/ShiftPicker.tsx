"use client";
import type { ShiftOption } from "@/lib/staff-api";
import { formatTimeOnly } from "@/lib/time";

/** The value sent to the server: a shift name, optionally followed by "|double". */
export function shiftChoiceValue(name: string, double: boolean): string {
  return double ? `${name}|double` : name;
}

/**
 * Shown only during a handover overlap, when two shifts are running at once. The first option (the incoming shift)
 * is preselected, so a person who doesn't touch it gets the same result as before. The database checks the choice.
 */
export function ShiftPicker({ options, timezone, name, double, onChange, disabled }: {
  options: ShiftOption[]; timezone: string; name: string; double: boolean;
  onChange: (name: string, double: boolean) => void; disabled?: boolean;
}) {
  if (options.length < 2) return null;
  const chosen = options.find((o) => o.name === name) ?? options[0]!;
  return (
    <fieldset className="card space-y-2" disabled={disabled}>
      <legend className="px-1 font-semibold">Which shift are you working?</legend>
      <p className="text-sm text-slate-600">Two shifts are overlapping for handover. Your return time depends on your shift.</p>
      {options.map((o) => (
        <label key={o.name} className="flex min-h-11 items-center gap-3 rounded-lg border border-slate-300 px-3">
          <input type="radio" name="shift-choice" value={o.name} checked={chosen.name === o.name} onChange={() => onChange(o.name, false)} className="h-5 w-5" />
          <span><strong>{o.name}</strong> <span className="text-slate-700">(return by {formatTimeOnly(o.ends_at, timezone)})</span></span>
        </label>
      ))}
      {chosen.double_until && (
        <label className="flex min-h-11 items-center gap-3 px-1">
          <input type="checkbox" checked={double} onChange={(e) => onChange(chosen.name, e.target.checked)} className="h-5 w-5" />
          <span>I&apos;m working a double shift (return by {formatTimeOnly(chosen.double_until, timezone)})</span>
        </label>
      )}
    </fieldset>
  );
}
