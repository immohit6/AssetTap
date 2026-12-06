"use client";
import { useActionState } from "react";
import { Feedback } from "@/components/ManageForms";
import { SubmitButton } from "@/components/SubmitButton";
import type { FormState } from "@/lib/form-state";
import {
  addPhoneAction, assignBayAction, bulkAllocationAction, assignStaffRoleAction, cancelReservationAction, clearBayAction, createDockAction, removeStaffRoleAction, replacePhoneAction,
  resolveReconciliationAction, saveRoleAction, savePoolAction, saveSettingsAction, setAllocationAction, setPhoneStateAction, tempAssignAction, tempRevokeAction, updatePhoneAction,
} from "@/app/manage/equipment/actions";

type Action = (s: FormState, f: FormData) => Promise<FormState>;
const EMPTY: FormState = {};

export interface RoleOption { id: string; label: string; group: string; kind: string; active: boolean }
export interface PoolOption { id: string; name: string; active: boolean }
export interface StaffOption { id: string; name: string }
export interface PhoneRow {
  id: string; name: string; short_code: string; extension: string | null; phone_number: string | null; description: string | null; status: string; state: string;
  mode: string | null; pool_id: string | null; fallback_pool_id: string | null; role_ids: string[]; staff_ids: string[];
}

/** One small form: its own feedback, its own button. Every field is re-validated in the database. */
export function MiniForm({ action, children, submit, pendingText, className = "flex flex-wrap items-end gap-2" }: {
  action: Action; children: React.ReactNode; submit: string; pendingText?: string; className?: string;
}) {
  const [state, run] = useActionState<FormState, FormData>(action, EMPTY);
  return (
    <form action={run} className="space-y-1">
      <div className={className}>
        {children}
        <SubmitButton className="btn btn-secondary min-h-10" pendingText={pendingText}>{submit}</SubmitButton>
      </div>
      <Feedback state={state} />
    </form>
  );
}

export function Text({ id, name, label, defaultValue, required, maxLength, placeholder, inputMode }: {
  id: string; name: string; label: string; defaultValue?: string | null; required?: boolean; maxLength?: number; placeholder?: string; inputMode?: "numeric" | "tel" | "text";
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} name={name} className="field" defaultValue={defaultValue ?? ""} required={required} maxLength={maxLength} placeholder={placeholder} inputMode={inputMode} autoComplete="off" />
    </div>
  );
}
export const Reason = ({ id }: { id: string }) => <Text id={id} name="reason" label="Reason (kept in the history)" required maxLength={200} />;
export const Hidden = ({ name, value }: { name: string; value: string }) => <input type="hidden" name={name} value={value} />;

// ---------------------------------------------------------------- phones
export function AddPhoneForm() {
  return (
    <MiniForm action={addPhoneAction as Action} submit="Add phone" className="grid gap-2 sm:grid-cols-2">
      <Text id="np-name" name="name" label="Phone name" required maxLength={120} placeholder="Ward 2 phone" />
      <Text id="np-number" name="phoneNumber" label="Phone number" maxLength={24} inputMode="tel" />
      <Text id="np-ext" name="extension" label="Extension" maxLength={12} inputMode="text" />
      <Text id="np-desc" name="description" label="Description" maxLength={200} />
    </MiniForm>
  );
}

export function EditPhoneForm({ p }: { p: PhoneRow }) {
  return (
    <MiniForm action={updatePhoneAction as Action} submit="Save details" className="grid gap-2 sm:grid-cols-2">
      <Hidden name="assetId" value={p.id} />
      <Text id={`ep-n-${p.id}`} name="name" label="Name" defaultValue={p.name} required maxLength={120} />
      <Text id={`ep-p-${p.id}`} name="phoneNumber" label="Phone number" defaultValue={p.phone_number} maxLength={24} inputMode="tel" />
      <Text id={`ep-e-${p.id}`} name="extension" label="Extension" defaultValue={p.extension} maxLength={12} />
      <Text id={`ep-d-${p.id}`} name="description" label="Description" defaultValue={p.description} maxLength={200} />
      <Reason id={`ep-r-${p.id}`} />
    </MiniForm>
  );
}

export function PhoneStateForm({ p }: { p: PhoneRow }) {
  const out = p.state === "out_of_service" || p.state === "faulty";
  return (
    <MiniForm action={setPhoneStateAction as Action} submit="Apply">
      <Hidden name="assetId" value={p.id} />
      <div>
        <label className="label" htmlFor={`ps-${p.id}`}>Change status</label>
        <select id={`ps-${p.id}`} name="state" className="field" defaultValue={out ? "in_service" : "out_of_service"}>
          <option value="in_service">Back in service</option>
          <option value="out_of_service">Out of service (inactive)</option>
          <option value="faulty">Faulty</option>
          <option value="retired">Retired (permanent)</option>
        </select>
      </div>
      <Reason id={`ps-r-${p.id}`} />
    </MiniForm>
  );
}

export function ReplacePhoneForm({ p }: { p: PhoneRow }) {
  return (
    <MiniForm action={replacePhoneAction as Action} submit="Replace handset" className="grid gap-2 sm:grid-cols-2">
      <Hidden name="assetId" value={p.id} />
      <Text id={`rp-n-${p.id}`} name="name" label="New handset name" defaultValue={p.name} required maxLength={120} />
      <Text id={`rp-p-${p.id}`} name="phoneNumber" label="Phone number" defaultValue={p.phone_number} maxLength={24} inputMode="tel" />
      <Text id={`rp-e-${p.id}`} name="extension" label="Extension" defaultValue={p.extension} maxLength={12} />
      <Text id={`rp-d-${p.id}`} name="description" label="Description" maxLength={200} />
      <Reason id={`rp-r-${p.id}`} />
    </MiniForm>
  );
}

// ---------------------------------------------------------------- who a phone is for
export function AllocationForm({ p, roles, pools, staff }: { p: PhoneRow; roles: RoleOption[]; pools: PoolOption[]; staff: StaffOption[] }) {
  const groups = [...new Set(roles.filter((r) => r.active).map((r) => r.group))];
  return (
    <MiniForm action={setAllocationAction as Action} submit="Save allocation" className="grid gap-3">
      <Hidden name="assetId" value={p.id} />
      <div>
        <label className="label" htmlFor={`al-m-${p.id}`}>This phone is</label>
        <select id={`al-m-${p.id}`} name="mode" className="field" defaultValue={p.mode ?? "none"}>
          <option value="none">Not set up yet (staff are told to ask their manager if the set-up switch is on)</option>
          <option value="dedicated">Assigned to the roles or people below (no one else is ever given it)</option>
          <option value="restricted">Restricted to the roles or people below (never given out automatically)</option>
          <option value="pool">In a shared pool (picked at random)</option>
        </select>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`al-p-${p.id}`}>Random pool (PCA phones only)</label>
          <select id={`al-p-${p.id}`} name="poolId" className="field" defaultValue={p.pool_id ?? ""}>
            <option value="">None</option>
            {pools.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </div>
      </div>
      <fieldset>
        <legend className="label">Roles</legend>
        <div className="space-y-2">
          {groups.map((g) => (
            <details key={g} open={roles.some((r) => r.group === g && p.role_ids.includes(r.id))} className="rounded-lg border border-slate-300 p-2">
              <summary className="cursor-pointer font-medium">{g}</summary>
              <div className="mt-1 grid gap-1 sm:grid-cols-2">
                {roles.filter((r) => r.active && r.group === g).map((r) => (
                  <label key={r.id} className="flex min-h-10 items-center gap-2"><input type="checkbox" name="roleIds" value={r.id} defaultChecked={p.role_ids.includes(r.id)} /> {r.label}</label>
                ))}
              </div>
            </details>
          ))}
        </div>
      </fieldset>
      <details className="rounded-lg border border-slate-300 p-2">
        <summary className="cursor-pointer font-medium">Individual people{p.staff_ids.length ? ` (${p.staff_ids.length})` : ""}</summary>
        <div className="mt-1 grid gap-1 sm:grid-cols-2">
          {staff.map((s) => (
            <label key={s.id} className="flex min-h-10 items-center gap-2"><input type="checkbox" name="staffIds" value={s.id} defaultChecked={p.staff_ids.includes(s.id)} /> {s.name}</label>
          ))}
        </div>
      </details>
      <Reason id={`al-r-${p.id}`} />
    </MiniForm>
  );
}

/** Allocate many phones in one step, by designation. */
export function BulkAllocationForm({ phones, roles, pools }: { phones: { id: string; name: string; extension: string | null; allocation: string }[]; roles: RoleOption[]; pools: PoolOption[] }) {
  const groups = [...new Set(roles.filter((r) => r.active).map((r) => r.group))];
  const common = ["Registered Nurse (RN)", "Enrolled Nurse (EN)", "Team Leader"];
  return (
    <MiniForm action={bulkAllocationAction as Action} submit="Allocate the ticked phones" pendingText="Saving…" className="grid gap-3">
      <fieldset>
        <legend className="label">Phones</legend>
        <div className="grid max-h-72 gap-1 overflow-y-auto rounded-lg border border-slate-300 p-2 sm:grid-cols-2">
          {phones.map((p) => (
            <label key={p.id} className="flex min-h-10 items-center gap-2"><input type="checkbox" name="assetIds" value={p.id} /> <span>{p.name}{p.extension ? ` (ext ${p.extension})` : ""} <span className="text-sm text-slate-600">· {p.allocation}</span></span></label>
          ))}
        </div>
      </fieldset>
      <div>
        <label className="label" htmlFor="bulk-mode">Make them</label>
        <select id="bulk-mode" name="mode" className="field" defaultValue="dedicated">
          <option value="dedicated">Assigned to the designations below (RNs, ENs and Team Leaders use these)</option>
          <option value="pool">Part of a shared pool (PCAs take any free phone from it)</option>
          <option value="restricted">Restricted to the designations below (never given out automatically)</option>
          <option value="none">Not set up</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor="bulk-pool">Pool (only for &quot;shared pool&quot;)</label>
        <select id="bulk-pool" name="poolId" className="field" defaultValue="">
          <option value="">Choose a pool</option>
          {pools.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </div>
      <fieldset>
        <legend className="label">Designations (for &quot;assigned&quot; or &quot;restricted&quot;)</legend>
        <div className="mb-2 grid gap-1 sm:grid-cols-3">
          {common.filter((c) => roles.some((r) => r.active && r.label === c)).map((c) => (
            <label key={c} className="flex min-h-10 items-center gap-2"><input type="checkbox" name="roleNames" value={c} /> {c}</label>
          ))}
        </div>
        {groups.map((g) => (
          <details key={g} className="rounded-lg border border-slate-300 p-2">
            <summary className="cursor-pointer font-medium">More: {g}</summary>
            <div className="mt-1 grid gap-1 sm:grid-cols-2">
              {roles.filter((r) => r.active && r.group === g && !common.includes(r.label)).map((r) => (
                <label key={r.id} className="flex min-h-10 items-center gap-2"><input type="checkbox" name="roleNames" value={r.label} /> {r.label}</label>
              ))}
            </div>
          </details>
        ))}
      </fieldset>
      <Reason id="bulk-reason" />
    </MiniForm>
  );
}

export function PoolForm({ pool, roles }: { pool?: { id: string; name: string; is_open: boolean; role_ids: string[]; active: boolean }; roles: RoleOption[] }) {
  const id = pool?.id ?? "new";
  return (
    <MiniForm action={savePoolAction as Action} submit={pool ? "Save pool" : "Create pool"} className="grid gap-2">
      {pool && <Hidden name="poolId" value={pool.id} />}
      <Text id={`pl-n-${id}`} name="name" label="Pool name" defaultValue={pool?.name} required maxLength={80} placeholder="PCA shared phones" />
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="isOpen" defaultChecked={pool?.is_open} /> Open to everyone (any role may be given a phone from this pool)</label>
      <details className="rounded-lg border border-slate-300 p-2">
        <summary className="cursor-pointer font-medium">Which roles use this pool</summary>
        <div className="mt-1 grid gap-1 sm:grid-cols-2">
          {roles.filter((r) => r.active).map((r) => (
            <label key={r.id} className="flex min-h-10 items-center gap-2"><input type="checkbox" name="roleIds" value={r.id} defaultChecked={pool?.role_ids.includes(r.id)} /> {r.label}</label>
          ))}
        </div>
      </details>
      {pool && <><Hidden name="activeField" value="1" /><label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="active" value="on" defaultChecked={pool.active} /> Active</label></>}
    </MiniForm>
  );
}

export function TempAssignForm({ p, staff }: { p: PhoneRow; staff: StaffOption[] }) {
  return (
    <MiniForm action={tempAssignAction as Action} submit="Assign for a while">
      <Hidden name="assetId" value={p.id} />
      <div>
        <label className="label" htmlFor={`ta-s-${p.id}`}>Person</label>
        <select id={`ta-s-${p.id}`} name="staffId" className="field" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <Text id={`ta-h-${p.id}`} name="hours" label="Hours (1 to 744)" required maxLength={4} inputMode="numeric" defaultValue="8" />
      <Reason id={`ta-r-${p.id}`} />
    </MiniForm>
  );
}

export function TempRevokeForm({ tempId }: { tempId: string }) {
  return (
    <MiniForm action={tempRevokeAction as Action} submit="End now">
      <Hidden name="tempId" value={tempId} />
      <Reason id={`tr-${tempId}`} />
    </MiniForm>
  );
}

// ---------------------------------------------------------------- roles
export function RoleForm() {
  return (
    <MiniForm action={saveRoleAction as Action} submit="Add role" className="grid gap-2 sm:grid-cols-3">
      <Text id="rl-n" name="label" label="Role name" required maxLength={80} placeholder="Falls Champion" />
      <div>
        <label className="label" htmlFor="rl-k">Type</label>
        <select id="rl-k" name="kind" className="field" defaultValue="professional">
          <option value="professional">Professional (what they are)</option>
          <option value="operational">Operational (what they are doing today)</option>
        </select>
      </div>
      <Text id="rl-g" name="group" label="Group" maxLength={60} defaultValue="Other" />
    </MiniForm>
  );
}

export function StaffRoleForm({ staff, roles }: { staff: StaffOption[]; roles: RoleOption[] }) {
  return (
    <MiniForm action={assignStaffRoleAction as Action} submit="Add role to person" className="grid gap-2 sm:grid-cols-2">
      <div>
        <label className="label" htmlFor="sr-s">Person</label>
        <select id="sr-s" name="staffId" className="field" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="sr-r">Role</label>
        <select id="sr-r" name="roleId" className="field" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {[...new Set(roles.filter((r) => r.active).map((r) => r.group))].map((g) => (
            <optgroup key={g} label={g}>{roles.filter((r) => r.active && r.group === g).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="sr-a">Type</label>
        <select id="sr-a" name="assignment" className="field" defaultValue="primary">
          <option value="primary">Professional designation (ongoing)</option>
          <option value="acting">Acting responsibility (for a shift)</option>
        </select>
      </div>
      <Text id="sr-h" name="hours" label="Acting hours (leave blank for no end)" maxLength={4} inputMode="numeric" />
    </MiniForm>
  );
}

export function RemoveRoleForm({ assignmentId, label }: { assignmentId: string; label: string }) {
  return (
    <MiniForm action={removeStaffRoleAction as Action} submit={`Remove ${label}`} className="flex items-end gap-2">
      <Hidden name="assignmentId" value={assignmentId} />
    </MiniForm>
  );
}

// ---------------------------------------------------------------- reservations
export function CancelReservationForm({ reservationId }: { reservationId: string }) {
  return (
    <MiniForm action={cancelReservationAction as Action} submit="Cancel reservation">
      <Hidden name="reservationId" value={reservationId} />
      <Reason id={`cr-${reservationId}`} />
    </MiniForm>
  );
}

export function ResolveForm({ reservationId }: { reservationId: string }) {
  return (
    <MiniForm action={resolveReconciliationAction as Action} submit="Mark as checked">
      <Hidden name="reservationId" value={reservationId} />
      <Reason id={`rs-${reservationId}`} />
    </MiniForm>
  );
}

// ---------------------------------------------------------------- settings and docks
export function SettingsForm({ s }: { s: { reservation_seconds: number; manual_phone_selection: boolean; return_reminder_minutes: number; require_hardware_ready: boolean; min_battery_pct: number | null } }) {
  return (
    <MiniForm action={saveSettingsAction as Action} submit="Save settings" className="grid gap-2 sm:grid-cols-2">
      <Text id="st-s" name="seconds" label="Hold a reserved phone for (seconds, 10 to 300)" defaultValue={String(s.reservation_seconds)} required maxLength={3} inputMode="numeric" />
      <Text id="st-m" name="reminderMinutes" label="Remind people to return (minutes before due, 0 = off)" defaultValue={String(s.return_reminder_minutes)} required maxLength={3} inputMode="numeric" />
      <Text id="st-b" name="minBattery" label="Do not hand out below this battery % (blank = off)" defaultValue={s.min_battery_pct === null ? "" : String(s.min_battery_pct)} maxLength={3} inputMode="numeric" />
      <div className="space-y-1">
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="manual" defaultChecked={s.manual_phone_selection} /> Let staff choose a specific phone</label>
        <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="requireHardware" defaultChecked={s.require_hardware_ready} /> Only hand out docked phones the dock reports as ready</label>
      </div>
    </MiniForm>
  );
}

export function DockForm() {
  return (
    <MiniForm action={createDockAction as Action} submit="Add dock" className="grid gap-2 sm:grid-cols-3">
      <Text id="dk-n" name="name" label="Dock name" required maxLength={60} placeholder="Nurses' station dock" />
      <div>
        <label className="label" htmlFor="dk-m">Dock model</label>
        <select id="dk-m" name="model" className="field" required defaultValue="">
          <option value="" disabled>Choose…</option>
          <option value="dect">AssetTap Dock DECT</option>
          <option value="android">AssetTap Dock Android</option>
        </select>
      </div>
      <Text id="dk-c" name="capacity" label="Compartments (1 to 48)" required maxLength={2} inputMode="numeric" defaultValue="8" />
    </MiniForm>
  );
}

export function BayForm({ dockId, phones }: { dockId: string; phones: { id: string; name: string }[] }) {
  return (
    <MiniForm action={assignBayAction as Action} submit="Place phone">
      <Hidden name="dockId" value={dockId} />
      <Text id={`bay-n-${dockId}`} name="bay" label="Compartment number" required maxLength={2} inputMode="numeric" />
      <div>
        <label className="label" htmlFor={`bay-a-${dockId}`}>Phone</label>
        <select id={`bay-a-${dockId}`} name="assetId" className="field" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {phones.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {phones.length === 0 && <p className="mt-1 text-sm text-slate-700">No phone fits this dock yet. Set a phone&apos;s handset type on the Hardware page (DECT or Android must match the dock).</p>}
      </div>
    </MiniForm>
  );
}

export function ClearBayForm({ dockId, bay }: { dockId: string; bay: number }) {
  return (
    <MiniForm action={clearBayAction as Action} submit={`Empty bay ${bay}`} className="flex items-end gap-2">
      <Hidden name="dockId" value={dockId} />
      <Hidden name="bay" value={String(bay)} />
    </MiniForm>
  );
}
