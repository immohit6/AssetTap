"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";

export default function ActionForm({ action, children, button, className = "space-y-3" }: {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  children: React.ReactNode;
  button: string;
  className?: string;
}) {
  const [state, formAction] = useActionState(action, {});
  return (
    <form action={formAction} className={className}>
      {children}
      {state.error && <p role="alert" className="text-sm font-medium text-red-700">{state.error}</p>}
      {state.message && <p role="status" className="text-sm font-medium text-brand-700">{state.message}</p>}
      <SubmitButton>{button}</SubmitButton>
    </form>
  );
}
