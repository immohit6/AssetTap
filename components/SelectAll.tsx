"use client";

/** A "tick every box" control for a list of checkboxes named `name` inside the same form. Retired rows are disabled and left alone. */
export function SelectAll({ name, label }: { name: string; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      className="h-5 w-5"
      onChange={(e) => {
        const boxes = e.currentTarget.form?.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][name="${name}"]:not(:disabled)`);
        boxes?.forEach((b) => { b.checked = e.currentTarget.checked; });
      }}
    />
  );
}
