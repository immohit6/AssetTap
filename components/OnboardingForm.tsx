"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";
import { onboardingAction } from "@/app/onboarding/actions";

const ZONES = ["Australia/Melbourne", "Australia/Sydney", "Australia/Brisbane", "Australia/Adelaide", "Australia/Perth", "Australia/Darwin", "Australia/Hobart"];

export function OnboardingForm() {
  const [state, action] = useActionState(onboardingAction, {} as FormState);
  return (
    <form action={action} className="card space-y-4">
      <div>
        <label htmlFor="orgName" className="label">Organisation name</label>
        <input id="orgName" name="orgName" required maxLength={120} className="field" placeholder="e.g. Demo Care Group" />
      </div>
      <div>
        <label htmlFor="facilityName" className="label">First facility (care home) name</label>
        <input id="facilityName" name="facilityName" required maxLength={120} className="field" placeholder="e.g. Wattle House" />
      </div>
      <div>
        <label htmlFor="timezone" className="label">Time zone</label>
        <select id="timezone" name="timezone" defaultValue="Australia/Melbourne" className="field">
          {ZONES.map((z) => <option key={z}>{z}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="overdueHours" className="label">Flag items as overdue after (hours)</label>
        <input id="overdueHours" name="overdueHours" type="number" min={1} max={720} defaultValue={12} required className="field" />
        <p className="mt-1 text-sm text-slate-600">An item checked out for longer than this shows as overdue. 12 hours suits most shifts.</p>
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      <SubmitButton pendingText="Setting up…">Create my facility</SubmitButton>
    </form>
  );
}
