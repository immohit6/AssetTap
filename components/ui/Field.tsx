import { useId, type ReactNode } from "react";

export interface ControlProps { id: string; "aria-describedby"?: string; "aria-invalid"?: true; "aria-required"?: true }

/**
 * Label, optional hint and error, wired to the control with matching ids so screen readers read them together.
 * The control is rendered by the caller: <Field label="Name">{(p) => <input className="field" {...p} />}</Field>
 */
export function Field({ label, hint, error, required, children }: {
  label: string; hint?: string; error?: string | null; required?: boolean; children: (props: ControlProps) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className="label">{label}{required && <span aria-hidden="true" className="text-red-700"> *</span>}</label>
      {children({ id, "aria-describedby": describedBy, ...(error ? { "aria-invalid": true as const } : {}), ...(required ? { "aria-required": true as const } : {}) })}
      {hint && <p id={hintId} className="mt-1 text-sm text-slate-600">{hint}</p>}
      {error && <p id={errorId} className="mt-1 text-sm font-medium text-red-800">{error}</p>}
    </div>
  );
}
