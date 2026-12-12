"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { Feedback } from "@/components/ManageForms";
import type { FormState } from "@/lib/form-state";
import { GUEST_CATEGORY_LABEL, GUEST_PRESET_LABEL, GUEST_PRESETS, type GuestCategory } from "@/lib/guests";
import {
  addGuestAction, convertGuestAction, extendGuestAction, guestSetupCodeAction, reauthoriseGuestAction, revokeGuestAction, setGuestEquipmentAction,
} from "@/app/manage/guests/actions";

type Action = (s: FormState, f: FormData) => Promise<FormState>;
const EMPTY: FormState = {};
export type AssetOption = { id: string; name: string; category: string | null };

/** Equipment pickers: whole categories (tick) and/or individual items. At least one is required; nothing is allowed by default. */
function EquipmentFields({ idp, categories, assets, selectedCategories = [], selectedAssets = [] }: {
  idp: string; categories: string[]; assets: AssetOption[]; selectedCategories?: string[]; selectedAssets?: string[];
}) {
  return (
    <fieldset className="space-y-2 sm:col-span-2">
      <legend className="label">Equipment they may use</legend>
      <p className="text-sm text-slate-700">Nothing is allowed unless you tick it. Anything else, including keys, stays off limits.</p>
      <div className="flex flex-wrap gap-3">
        {categories.length === 0 && <span className="text-sm text-slate-600">No equipment categories yet. Choose individual items below.</span>}
        {categories.map((c) => (
          <label key={c} className="flex min-h-10 items-center gap-2"><input type="checkbox" name="categories" value={c} defaultChecked={selectedCategories.includes(c.toLowerCase())} /> All {c.toLowerCase()} items</label>
        ))}
      </div>
      {assets.length > 0 && (
        <details className="rounded-lg border border-slate-300 p-2">
          <summary className="cursor-pointer font-medium">Or choose individual items{selectedAssets.length ? ` (${selectedAssets.length} chosen)` : ""}</summary>
          <div className="mt-2 grid gap-1 sm:grid-cols-2">
            {assets.map((a) => (
              <label key={a.id} className="flex min-h-10 items-center gap-2" htmlFor={`${idp}-${a.id}`}>
                <input id={`${idp}-${a.id}`} type="checkbox" name="assetIds" value={a.id} defaultChecked={selectedAssets.includes(a.id)} /> {a.name}{a.category ? <span className="text-sm text-slate-600"> ({a.category})</span> : null}
              </label>
            ))}
          </div>
        </details>
      )}
    </fieldset>
  );
}

function WindowFields({ idp, tz }: { idp: string; tz: string }) {
  const [preset, setPreset] = useState<string>("8h");
  return (
    <>
      <div>
        <label className="label" htmlFor={`${idp}-preset`}>How long</label>
        <select id={`${idp}-preset`} name="preset" className="field" value={preset} onChange={(e) => setPreset(e.target.value)}>
          {GUEST_PRESETS.map((p) => <option key={p} value={p}>{GUEST_PRESET_LABEL[p]}</option>)}
        </select>
        {preset !== "custom" && <p className="mt-1 text-sm text-slate-600">Starts now unless you pick a later start.</p>}
      </div>
      <div>
        <label className="label" htmlFor={`${idp}-start`}>Access starts{preset === "custom" ? "" : " (optional)"} ({tz})</label>
        <input id={`${idp}-start`} name="startsAt" type="datetime-local" required={preset === "custom"} className="field" />
      </div>
      {preset === "custom" && (
        <div>
          <label className="label" htmlFor={`${idp}-end`}>Access expires ({tz})</label>
          <input id={`${idp}-end`} name="expiresAt" type="datetime-local" required className="field" />
        </div>
      )}
    </>
  );
}

export function AddGuestForm({ categories, assets, tz }: { categories: string[]; assets: AssetOption[]; tz: string }) {
  const [state, action] = useActionState<FormState, FormData>(addGuestAction as Action, EMPTY);
  const [category, setCategory] = useState<GuestCategory>("agency");
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok) ref.current?.reset(); }, [state]);
  return (
    <form ref={ref} action={action} className="card grid gap-3 sm:grid-cols-2">
      <h2 className="text-xl font-semibold sm:col-span-2">Add guest staff</h2>
      <p className="text-slate-700 sm:col-span-2">Choose when the guest can access equipment and what they can use.</p>
      <div className="rounded-lg border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-brand-900 sm:col-span-2">
        <p className="font-semibold">Asset Tap assigns the Employee ID</p>
        <p className="mt-1">After you add the guest, we’ll show their ID and a one-time setup code. Give them both so they can choose their PIN.</p>
      </div>
      <div><label className="label" htmlFor="g-name">Full name</label><input id="g-name" name="name" required maxLength={80} className="field" autoComplete="off" /></div>
      <div>
        <label className="label" htmlFor="g-cat">Category</label>
        <select id="g-cat" name="category" className="field" value={category} onChange={(e) => setCategory(e.target.value as GuestCategory)}>
          {(Object.keys(GUEST_CATEGORY_LABEL) as GuestCategory[]).filter((c) => c !== "permanent").map((c) => <option key={c} value={c}>{GUEST_CATEGORY_LABEL[c]}</option>)}
        </select>
      </div>
      {category === "agency" && <div><label className="label" htmlFor="g-agency">Agency name</label><input id="g-agency" name="agencyName" required maxLength={80} className="field" /></div>}
      <WindowFields idp="g" tz={tz} />
      <EquipmentFields idp="g-a" categories={categories} assets={assets} />
      <div className="sm:col-span-2"><label className="label" htmlFor="g-other">Other equipment categories (optional, separate with commas)</label><input id="g-other" name="otherCategories" maxLength={200} className="field" /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="g-reason">Reason or notes (optional)</label><input id="g-reason" name="reason" maxLength={300} className="field" placeholder="e.g. Cover for sick leave" /></div>
      <div className="sm:col-span-2"><SubmitButton pendingText="Adding…">Add guest</SubmitButton></div>
      <div className="sm:col-span-2"><Feedback state={state} /></div>
    </form>
  );
}

function Small({ title, children }: { title: string; children: React.ReactNode }) {
  return <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">{title}</summary><div className="mt-2 max-w-md space-y-2">{children}</div></details>;
}

export function ExtendGuestForm({ staffId, tz }: { staffId: string; tz: string }) {
  const [state, action] = useActionState<FormState, FormData>(extendGuestAction as Action, EMPTY);
  return (
    <Small title="Extend">
      <form action={action} className="space-y-2">
        <input type="hidden" name="staffId" value={staffId} />
        <div><label className="label" htmlFor={`x-${staffId}`}>New expiry ({tz})</label><input id={`x-${staffId}`} name="expiresAt" type="datetime-local" required className="field" /></div>
        <div><label className="label" htmlFor={`xr-${staffId}`}>Reason (optional)</label><input id={`xr-${staffId}`} name="reason" maxLength={300} className="field" /></div>
        <SubmitButton className="btn btn-secondary min-h-10" pendingText="Saving…">Extend access</SubmitButton>
        <Feedback state={state} />
      </form>
    </Small>
  );
}

export function RevokeGuestForm({ staffId }: { staffId: string }) {
  const [state, action] = useActionState<FormState, FormData>(revokeGuestAction as Action, EMPTY);
  return (
    <Small title="Revoke now">
      <form action={action} className="space-y-2">
        <input type="hidden" name="staffId" value={staffId} />
        <p className="text-sm text-slate-700">Stops new collections straight away. Anything they hold stays recorded as held until it is returned: nothing is returned automatically.</p>
        <div><label className="label" htmlFor={`rv-${staffId}`}>Reason</label><input id={`rv-${staffId}`} name="reason" required minLength={3} maxLength={300} className="field" /></div>
        <SubmitButton className="btn btn-danger min-h-10" pendingText="Revoking…">Revoke access</SubmitButton>
        <Feedback state={state} />
      </form>
    </Small>
  );
}

export function ReauthoriseGuestForm({ staffId, categories, assets, tz }: { staffId: string; categories: string[]; assets: AssetOption[]; tz: string }) {
  const [state, action] = useActionState<FormState, FormData>(reauthoriseGuestAction as Action, EMPTY);
  return (
    <Small title="Authorise another shift">
      <form action={action} className="grid gap-2">
        <input type="hidden" name="staffId" value={staffId} />
        <WindowFields idp={`re-${staffId}`} tz={tz} />
        <EquipmentFields idp={`re-${staffId}`} categories={categories} assets={assets} />
        <div><label className="label" htmlFor={`rer-${staffId}`}>Reason (optional)</label><input id={`rer-${staffId}`} name="reason" maxLength={300} className="field" /></div>
        <SubmitButton className="btn btn-secondary min-h-10" pendingText="Saving…">Authorise</SubmitButton>
        <Feedback state={state} />
      </form>
    </Small>
  );
}

export function GuestEquipmentForm({ staffId, categories, assets, selectedCategories, selectedAssets }: {
  staffId: string; categories: string[]; assets: AssetOption[]; selectedCategories: string[]; selectedAssets: string[];
}) {
  const [state, action] = useActionState<FormState, FormData>(setGuestEquipmentAction as Action, EMPTY);
  return (
    <Small title="Equipment">
      <form action={action} className="grid gap-2">
        <input type="hidden" name="staffId" value={staffId} />
        <EquipmentFields idp={`eq-${staffId}`} categories={categories} assets={assets} selectedCategories={selectedCategories} selectedAssets={selectedAssets} />
        <SubmitButton className="btn btn-secondary min-h-10" pendingText="Saving…">Save equipment</SubmitButton>
        <Feedback state={state} />
      </form>
    </Small>
  );
}

export function GuestSetupCodeForm({ staffId, employeeRef }: { staffId: string; employeeRef: string }) {
  const [state, action] = useActionState<FormState, FormData>(guestSetupCodeAction as Action, EMPTY);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="staffId" value={staffId} /><input type="hidden" name="employeeRef" value={employeeRef} />
      <SubmitButton className="btn btn-secondary min-h-10" pendingText="Creating…">New setup code</SubmitButton>
      <Feedback state={state} />
    </form>
  );
}

export function ConvertGuestForm({ staffId }: { staffId: string }) {
  const [state, action] = useActionState<FormState, FormData>(convertGuestAction as Action, EMPTY);
  return (
    <Small title="Make permanent">
      <form action={action} className="space-y-2">
        <input type="hidden" name="staffId" value={staffId} />
        <p className="text-sm text-slate-700">Keeps the same person, Employee ID, PIN and every past record. Access limits no longer apply.</p>
        <div><label className="label" htmlFor={`cv-${staffId}`}>Reason</label><input id={`cv-${staffId}`} name="reason" required minLength={3} maxLength={300} className="field" placeholder="e.g. Offered a permanent role" /></div>
        <SubmitButton className="btn btn-secondary min-h-10" pendingText="Saving…">Make permanent</SubmitButton>
        <Feedback state={state} />
      </form>
    </Small>
  );
}
