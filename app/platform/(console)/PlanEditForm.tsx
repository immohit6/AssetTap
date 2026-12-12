"use client";

import { useState, type FormEvent, type ReactNode } from "react";

/** The server action still owns validation and saving. This only describes the current form. */
export function PlanEditForm({ action, className, showCleanStatus = false, children }: {
  action: (data: FormData) => Promise<void>;
  className?: string;
  showCleanStatus?: boolean;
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
      <p role="status" className={dirty || showCleanStatus
        ? `col-span-full rounded-lg px-3 py-2 text-sm font-medium ${dirty ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700"}`
        : "sr-only"}>
        {dirty ? "Unsaved changes" : showCleanStatus ? "No unsaved changes" : ""}
      </p>
      {children}
    </form>
  );
}
