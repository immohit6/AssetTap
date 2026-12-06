"use client";
import { useActionState } from "react";
import {
  emergencyCustodyAction, emergencyReturnAction, registerControllerAction, revokeControllerAction, unsecureDockAction, setActingAction, setDesignationAction, setHandsetTypeAction,
  setStationAction, setupRequiredAction, telemetrySettingsAction,
} from "@/app/manage/equipment/hardware/actions";
import { Hidden, MiniForm, Reason, Text, type RoleOption } from "@/components/EquipmentForms";
import { Feedback } from "@/components/ManageForms";
import { SubmitButton } from "@/components/SubmitButton";
import { EMERGENCY_STATES, HANDSET_LABEL } from "@/lib/dock";
import type { FormState } from "@/lib/form-state";

type Action = (s: FormState, f: FormData) => Promise<FormState>;
type Option = { id: string; name: string };

export function SetupRequiredForm({ on }: { on: boolean }) {
  return (
    <MiniForm action={setupRequiredAction as Action} submit="Save">
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="on" defaultChecked={on} /> Phones must be set up before staff can collect them</label>
    </MiniForm>
  );
}

export function HandsetTypeForm({ assetId, current, locked }: { assetId: string; current: string | null; locked: boolean }) {
  return (
    <MiniForm action={setHandsetTypeAction as Action} submit="Save">
      <Hidden name="assetId" value={assetId} />
      <div>
        <label className="label" htmlFor={`ht-${assetId}`}>Handset type</label>
        <select id={`ht-${assetId}`} name="handsetType" className="field" defaultValue={current ?? ""} disabled={locked}>
          <option value="">Not set</option>
          {Object.entries(HANDSET_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
    </MiniForm>
  );
}

/**
 * Stays mounted after a controller exists so the one-time secret (shown straight after registering) is not lost
 * when the page refreshes and the form itself is no longer needed.
 */
export function RegisterControllerForm({ dockId, hasController }: { dockId: string; hasController: boolean }) {
  const [state, run] = useActionState<FormState, FormData>(registerControllerAction, {});
  return (
    <form action={run} className="space-y-1">
      {!hasController && (
        <div className="flex flex-wrap items-end gap-2">
          <Hidden name="dockId" value={dockId} />
          <Text id={`rc-${dockId}`} name="label" label="Controller name" required maxLength={60} placeholder="Ward 2 dock controller" />
          <SubmitButton className="btn btn-secondary min-h-10">Register controller</SubmitButton>
        </div>
      )}
      <Feedback state={state} />
    </form>
  );
}

export function RevokeControllerForm({ controllerId }: { controllerId: string }) {
  return (
    <MiniForm action={revokeControllerAction as Action} submit="Revoke controller">
      <Hidden name="controllerId" value={controllerId} />
      <Reason id={`rv-${controllerId}`} />
    </MiniForm>
  );
}

export function UnsecureDockForm({ dockId }: { dockId: string }) {
  return (
    <MiniForm action={unsecureDockAction as Action} submit="End secured use">
      <Hidden name="dockId" value={dockId} />
      <Reason id={`us-${dockId}`} />
    </MiniForm>
  );
}

export function StationForm({ kioskId, dockId, docks }: { kioskId: string; dockId: string | null; docks: Option[] }) {
  return (
    <MiniForm action={setStationAction as Action} submit="Save station">
      <Hidden name="kioskId" value={kioskId} />
      <div>
        <label className="label" htmlFor={`stn-${kioskId}`}>Station</label>
        <select id={`stn-${kioskId}`} name="dockId" className="field" defaultValue={dockId ?? ""}>
          <option value="">Whole facility (no station)</option>
          {docks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </div>
    </MiniForm>
  );
}

export function TelemetryForm({ seconds }: { seconds: number }) {
  return (
    <MiniForm action={telemetrySettingsAction as Action} submit="Save">
      <Text id="tl-s" name="seconds" label="A dock report counts as fresh for (seconds, 15 to 3600)" defaultValue={String(seconds)} required maxLength={4} inputMode="numeric" />
    </MiniForm>
  );
}

export function EmergencyCustodyForm({ phones, staff }: { phones: Option[]; staff: Option[] }) {
  return (
    <MiniForm action={emergencyCustodyAction as Action} submit="Record emergency handover" className="grid gap-2 sm:grid-cols-2">
      <Select id="ec-a" name="assetId" label="Phone" options={phones} />
      <Select id="ec-s" name="staffId" label="Given to" options={staff} />
      <div>
        <label className="label" htmlFor="ec-h">What was the dock doing?</label>
        <select id="ec-h" name="hardwareState" className="field" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {Object.entries(EMERGENCY_STATES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          <option value="manager_saw_removed">I saw the phone had already been taken</option>
        </select>
      </div>
      <Reason id="ec-r" />
    </MiniForm>
  );
}

export function EmergencyReturnForm({ phones }: { phones: Option[] }) {
  return (
    <MiniForm action={emergencyReturnAction as Action} submit="Record emergency return" className="grid gap-2 sm:grid-cols-2">
      <Select id="er-a" name="assetId" label="Phone" options={phones} />
      <div>
        <label className="label" htmlFor="er-h">What was the dock doing?</label>
        <select id="er-h" name="hardwareState" className="field" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {Object.entries(EMERGENCY_STATES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          <option value="manager_saw_returned">I saw the phone was back</option>
        </select>
      </div>
      <Reason id="er-r" />
    </MiniForm>
  );
}

function Select({ id, name, label, options }: { id: string; name: string; label: string; options: Option[] }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} name={name} className="field" required defaultValue="">
        <option value="" disabled>Choose…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </div>
  );
}

function roleSelect(id: string, roles: RoleOption[], kind: string) {
  const list = roles.filter((r) => r.active && r.kind === kind);
  return (
    <div>
      <label className="label" htmlFor={id}>Role</label>
      <select id={id} name="roleId" className="field" required defaultValue="">
        <option value="" disabled>Choose…</option>
        {[...new Set(list.map((r) => r.group))].map((g) => <optgroup key={g} label={g}>{list.filter((r) => r.group === g).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>)}
      </select>
    </div>
  );
}

export function DesignationForm({ staff, roles }: { staff: Option[]; roles: RoleOption[] }) {
  return (
    <MiniForm action={setDesignationAction as Action} submit="Save designation" className="grid gap-2 sm:grid-cols-2">
      <Select id="dg-s" name="staffId" label="Person" options={staff} />
      {roleSelect("dg-r", roles, "professional")}
      <Reason id="dg-why" />
    </MiniForm>
  );
}

export function ActingForm({ staff, roles }: { staff: Option[]; roles: RoleOption[] }) {
  return (
    <MiniForm action={setActingAction as Action} submit="Save acting responsibility" className="grid gap-2 sm:grid-cols-2">
      <Select id="ac-s" name="staffId" label="Person" options={staff} />
      {roleSelect("ac-r", roles, "operational")}
      <div><label className="label" htmlFor="ac-a">First day (blank = today)</label><input id="ac-a" name="startDate" type="date" className="field" /></div>
      <div><label className="label" htmlFor="ac-b">Last day (required, up to 90 days)</label><input id="ac-b" name="endDate" type="date" className="field" required /></div>
      <Reason id="ac-why" />
    </MiniForm>
  );
}
