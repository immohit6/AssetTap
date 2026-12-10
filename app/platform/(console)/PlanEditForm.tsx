"use client";

import { useState, type FormEvent, type ReactNode } from "react";

/** The server action still owns validation and saving. This only describes the current form. */
export function PlanEditForm({ action, className, children }: {
  action: (data: FormData) => Promise<void>;
  className?: string;
  children: ReactNode;
}) {
  const [dirty, setDirty] = useState(false);

  function onInput(event: FormEvent<HTMLFormElement>) {
    const changed = Array.from(event.currentTarget.elements).some((field) => {
      if (!(field instanceof HTMLInputElement) || !field.name || field.type === "hidden" || field.disabled) return false;
      return field.type === "checkbox" ? field.checked !== field.defaultChecked : field.value !== field.defaultValue;
    });
    setDirty(changed);
  }

  return (
    <form action={action} className={className} onInput={onInput} onReset={() => setDirty(false)}>
      <p role="status" className={dirty ? "rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 sm:col-span-2" : "sr-only"}>{dirty ? "Unsaved changes" : ""}</p>
      {children}
    </form>
  );
}
