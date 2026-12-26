"use client";
import { useActionState, useEffect, useRef } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";
import {
  createAssetAction, createKioskAction, createStaffAction, issueSetupCodeAction, reissueKioskAction, setStaffDesignationAction, updateAssetAction,
} from "@/app/manage/actions";

type Action = (s: FormState, f: FormData) => Promise<FormState>;
const EMPTY: FormState = {};

export function Feedback({ state }: { state: FormState }) {
  return (
    <>
      <p role="alert" aria-live="polite" className="min-h-5 font-medium text-red-700">{state.error ?? ""}</p>
      {state.message && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
      {state.secret && <SecretBox label={state.secret.label} value={state.secret.value} qrSvg={state.secret.qrSvg} />}
    </>
  );
}

/** Shown once, straight from the server response. Never stored or logged. */
function SecretBox({ label, value, qrSvg }: { label: string; value: string; qrSvg?: string }) {
  const long = value.length > 12;
  return (
    <div role="status" className="rounded-lg border-2 border-amber-500 bg-amber-50 p-3">
      <p className="text-sm font-semibold text-amber-900">{label}. Shown once: copy it or write it down now.</p>
      {qrSvg && (
        <figure className="my-3 flex flex-col items-center gap-2">
          {/* The SVG is generated on our server from our own link; it contains no user input. */}
          <div className="h-56 w-56 rounded bg-white p-2" role="img" aria-label="QR code of the enrolment link" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <figcaption className="text-sm text-slate-700">On the tablet, open the camera and scan this code, then tap &quot;Set up this tablet&quot;. It registers the tablet to this facility and then stops working.</figcaption>
        </figure>
      )}
      <p className={`mt-1 select-all break-all font-mono font-bold text-slate-900 ${long ? "text-sm" : "text-3xl tracking-widest"}`}>{value}</p>
    </div>
  );
}

function useResetOnSuccess(state: FormState) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok) ref.current?.reset(); }, [state]);
  return ref;
}

export function AddAssetForm() {
  const [state, action] = useActionState<FormState, FormData>(createAssetAction as Action, EMPTY);
  const ref = useResetOnSuccess(state);
  return (
    <form ref={ref} action={action} className="card grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <div><label className="label" htmlFor="a-name">Name</label><input id="a-name" name="name" required maxLength={120} className="field" placeholder="e.g. Ward phone 1" /></div>
      <div><label className="label" htmlFor="a-cat">Category (optional)</label><input id="a-cat" name="category" maxLength={60} className="field" placeholder="e.g. Phone, Radio, Key" /></div>
      <SubmitButton pendingText="Adding…">Add equipment</SubmitButton>
      <div className="sm:col-span-3"><Feedback state={state} /></div>
    </form>
  );
}

export function EditAssetForm({ id, name, category }: { id: string; name: string; category: string }) {
  const [state, action] = useActionState<FormState, FormData>(updateAssetAction as Action, EMPTY);
  return (
    <form action={action} className="card space-y-3">
      <input type="hidden" name="assetId" value={id} />
      <div><label className="label" htmlFor="e-name">Name</label><input id="e-name" name="name" required maxLength={120} defaultValue={name} className="field" /></div>
      <div><label className="label" htmlFor="e-cat">Category</label><input id="e-cat" name="category" maxLength={60} defaultValue={category} className="field" /></div>
      <Feedback state={state} />
      <SubmitButton>Save changes</SubmitButton>
    </form>
  );
}

export interface DesignationOption { id: string; label: string; group: string }

/** `designations` is only passed to managers who may set them (allocation permission); without it the field is left out. */
export function AddStaffForm({ designations }: { designations?: DesignationOption[] }) {
  const [state, action] = useActionState<FormState, FormData>(createStaffAction as Action, EMPTY);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok) ref.current?.reset(); }, [state]);
  return (
    <form ref={ref} action={action} className={`card grid gap-3 sm:items-end ${designations ? "sm:grid-cols-[1fr_1fr_1fr_auto]" : "sm:grid-cols-[1fr_1fr_auto]"}`}>
      <div><label className="label" htmlFor="s-name">Staff member&apos;s name</label><input id="s-name" name="displayName" required maxLength={80} className="field" placeholder="e.g. Alex Demo" /></div>
      <div><label className="label" htmlFor="s-ref">Employee ID</label><input id="s-ref" name="employeeRef" required maxLength={40} className="field" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="e.g. 10442 or A-1001" /></div>
      {designations && (
        <div>
          <label className="label" htmlFor="s-role">Designation</label>
          <select id="s-role" name="roleId" className="field" defaultValue="">
            <option value="">Choose later</option>
            {[...new Set(designations.map((d) => d.group))].map((g) => (
              <optgroup key={g} label={g}>{designations.filter((d) => d.group === g).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</optgroup>
            ))}
          </select>
        </div>
      )}
      <SubmitButton pendingText="Adding…">Add and create setup code</SubmitButton>
      {designations && <p className="text-sm text-slate-600 sm:col-span-4 sm:-mt-1">The designation decides which phones they can collect. You can also choose it later.</p>}
      {(state.ok || state.error) && <div className={designations ? "sm:col-span-4" : "sm:col-span-3"}><Feedback state={state} /></div>}
    </form>
  );
}

/** Set or change one person's professional designation, from their row on the Staff list. */
export function SetDesignationForm({ staffId, name, designations, currentId }: { staffId: string; name: string; designations: DesignationOption[]; currentId?: string }) {
  const [state, action] = useActionState<FormState, FormData>(setStaffDesignationAction as Action, EMPTY);
  return (
    <form action={action} className="max-w-xs space-y-2 pb-2">
      <input type="hidden" name="staffId" value={staffId} />
      <label className="label" htmlFor={`des-${staffId}`}>Designation for {name}</label>
      <select id={`des-${staffId}`} name="roleId" required className="field" defaultValue={currentId ?? ""}>
        <option value="" disabled>Choose…</option>
        {[...new Set(designations.map((d) => d.group))].map((g) => (
          <optgroup key={g} label={g}>{designations.filter((d) => d.group === g).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</optgroup>
        ))}
      </select>
      <SubmitButton className="btn btn-secondary" pendingText="Saving…">Save designation</SubmitButton>
      {(state.ok || state.error) && <Feedback state={state} />}
    </form>
  );
}

/** Creates a one-time setup code. Asks for an Employee ID only when the person has none yet. */
export function SetupCodeForm({ staffId, displayName, needsId, label }: { staffId: string; displayName: string; needsId: boolean; label: string }) {
  const [state, action] = useActionState<FormState, FormData>(issueSetupCodeAction as Action, EMPTY);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="staffId" value={staffId} /><input type="hidden" name="displayName" value={displayName} />
      {needsId && (
        <div><label className="label" htmlFor={`ref-${staffId}`}>Employee ID</label><input id={`ref-${staffId}`} name="employeeRef" required maxLength={40} className="field" autoComplete="off" autoCapitalize="none" spellCheck={false} /></div>
      )}
      <SubmitButton className="btn btn-secondary min-h-10" pendingText="Creating…">{label}</SubmitButton>
      <Feedback state={state} />
    </form>
  );
}

export function AddKioskForm() {
  const [state, action] = useActionState<FormState, FormData>(createKioskAction as Action, EMPTY);
  const ref = useResetOnSuccess(state);
  return (
    <form ref={ref} action={action} className="card grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
      <div><label className="label" htmlFor="k-name">Tablet name</label><input id="k-name" name="name" required maxLength={80} className="field" placeholder="e.g. Nurses station tablet" /></div>
      <SubmitButton pendingText="Creating…">Create tablet</SubmitButton>
      <div className="sm:col-span-2"><Feedback state={state} /></div>
    </form>
  );
}

export function ReissueKioskForm({ kioskId }: { kioskId: string }) {
  const [state, action] = useActionState<FormState, FormData>(reissueKioskAction as Action, EMPTY);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="kioskId" value={kioskId} />
      <SubmitButton className="btn btn-secondary min-h-10" pendingText="…">New link and QR code</SubmitButton>
      <Feedback state={state} />
    </form>
  );
}
