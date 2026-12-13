"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";
import { detailsAction } from "@/app/account/details/actions";

const ZONES = ["Australia/Melbourne", "Australia/Sydney", "Australia/Brisbane", "Australia/Adelaide", "Australia/Perth", "Australia/Darwin", "Australia/Hobart"];

export function DetailsForm() {
  const [state, action] = useActionState(detailsAction, {} as FormState);
  return (
    <form action={action} className="card space-y-4">
      <div>
        <label htmlFor="orgName" className="label">Organisation name</label>
        <input id="orgName" name="orgName" required maxLength={120} autoComplete="organization" className="field" placeholder="e.g. Demo Care Group" />
      </div>
      <div>
        <label htmlFor="facilityName" className="label">First facility name</label>
        <input id="facilityName" name="facilityName" required maxLength={120} className="field" placeholder="e.g. Wattle House" />
      </div>
      <div>
        <label htmlFor="timezone" className="label">Time zone</label>
        <select id="timezone" name="timezone" defaultValue="Australia/Melbourne" className="field">
          {ZONES.map((z) => <option key={z}>{z}</option>)}
        </select>
        <p className="mt-1 text-sm text-slate-600">Shifts and due times use this time zone.</p>
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      <SubmitButton pendingText="Saving…">Open my dashboard</SubmitButton>
    </form>
  );
}
