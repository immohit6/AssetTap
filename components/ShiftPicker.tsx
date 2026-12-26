"use client";
import type { ShiftOption } from "@/lib/staff-api";
import { formatInTimeZone } from "@/lib/time";

/** The value sent to the server: a shift name, optionally followed by "|double". */
export function shiftChoiceValue(name: string, double: boolean): string {
  return double ? `${name}|double` : name;
}

/**
 * Shown only during a handover overlap, when two shifts are running at once. The first option (the incoming shift)
 * is preselected, so a person who doesn't touch it gets the same result as before. The database checks the choice.
 */
export function ShiftPicker({ options, timezone, name, double, onChange, disabled }: {
  options: (ShiftOption & { starts_at?: string; starting_soon?: boolean })[]; timezone: string; name: string; double: boolean;
  onChange: (name: string, double: boolean) => void; disabled?: boolean;
}) {
  if (options.length < 2 && !options[0]?.starting_soon) return null;
  const chosen = options.find((o) => o.name === name) ?? options[0]!;
  return (
    <fieldset className="min-w-0 space-y-2" disabled={disabled}>
      <legend className="mb-1 text-xl font-extrabold">Which shift are you working?</legend>
      <p className="text-base text-slate-700">Choose from the shifts available to you. Your return time is confirmed after you collect.</p>
      {options.map((option, index) => (
        <label key={option.name} className="flex min-h-16 items-center gap-4 rounded-2xl border-2 border-slate-300 bg-white px-4 py-3 has-checked:border-brand-700 has-checked:bg-brand-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus">
          <input type="radio" name="shift-choice" value={option.name} checked={chosen.name === option.name}
            onChange={() => onChange(option.name, false)} className="size-7 shrink-0 accent-brand-700" />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2">
              <strong className="wrap-anywhere">{option.name}</strong>
              {index === 0 && <span className="text-xs font-semibold text-brand-700">Default</span>}
            </span>
            <span className="block text-base text-slate-700">
              {option.starting_soon && option.starts_at && <>Starts <time dateTime={option.starts_at}>{formatInTimeZone(option.starts_at, timezone)}</time> · </>}Shift ends <time dateTime={option.ends_at}>{formatInTimeZone(option.ends_at, timezone)}</time>
            </span>
          </span>
        </label>
      ))}
      {chosen.double_until && (
        <label className="flex min-h-16 items-center gap-4 rounded-2xl border-2 border-slate-300 bg-white px-4 py-3 has-checked:border-brand-700 has-checked:bg-brand-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus">
          <input type="checkbox" checked={double} onChange={(e) => onChange(chosen.name, e.target.checked)} className="size-7 shrink-0 accent-brand-700" />
          <span className="min-w-0">
            <span className="block font-semibold">I&apos;m working a double shift</span>
            <span className="block text-base text-slate-700">
              Double shift ends <time dateTime={chosen.double_until}>{formatInTimeZone(chosen.double_until, timezone)}</time>
            </span>
          </span>
        </label>
      )}
    </fieldset>
  );
}
