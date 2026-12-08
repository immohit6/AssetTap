import type { Metadata } from "next";
import { PERSONAL_ALERT_KINDS } from "@/lib/notification-kinds";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Card, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { saveAlertSettingsAction, saveAutoMissingAction, saveNotificationPrefsAction, saveRulesAction, setBadgeSigninAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

const SLOTS = 4;
/** Suggested starting point, not a real roster: managers adjust these to their own facility. */
const DEFAULT_SHIFTS = [{ name: "AM", start: "07:00", end: "15:15" }, { name: "PM", start: "15:00", end: "23:15" }, { name: "Night", start: "23:00", end: "07:15" }];

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; detail?: string; defaults?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can } = await getManagerContext();
  const { data } = await supabase.from("shifts").select("name, starts_at, ends_at").eq("facility_id", facility.id).order("starts_at");
  const saved = (data ?? []).map((s) => ({ name: String(s.name), start: String(s.starts_at).slice(0, 5), end: String(s.ends_at).slice(0, 5) }));
  // No shifts yet, or the manager asked to restore the defaults: prefill the suggested timings (nothing is saved until they press Save).
  const usingDefaults = saved.length === 0 || sp.defaults === "1";
  const shifts = usingDefaults ? DEFAULT_SHIFTS : saved;
  const dueRule = usingDefaults && saved.length === 0 ? "end_of_shift" : facility.due_rule;
  const canEdit = can("manage_shifts");
  const { data: prefRows } = await supabase.from("notification_prefs").select("kind, enabled");
  const pref = (kind: string) => (prefRows ?? []).find((p) => p.kind === kind)?.enabled ?? true;

  return (
    <>
      <PageHeader title="Settings" intro={`Rules for ${facility.name}. Times are in ${facility.timezone}.`} />
      <Flash ok={sp.ok} error={sp.error} />
      {sp.error === "rules_invalid" && sp.detail && <Alert tone="danger" className="mb-4">{sp.detail}</Alert>}
      <Card title="When equipment is due back">
        {!canEdit && <Alert tone="info" className="mb-3">Your role can see these rules but not change them.</Alert>}
        <form action={saveRulesAction} className="space-y-4">
          <fieldset className="space-y-2" disabled={!canEdit}>
            <legend className="label">Due time</legend>
            <label className="flex items-start gap-2"><input type="radio" name="dueRule" value="hours" defaultChecked={dueRule === "hours"} className="mt-1.5 h-4 w-4" />
              <span><strong>A set number of hours</strong> after it was collected.</span></label>
            <label className="flex items-start gap-2"><input type="radio" name="dueRule" value="end_of_shift" defaultChecked={dueRule === "end_of_shift"} className="mt-1.5 h-4 w-4" />
              <span><strong>Return by the end of the assigned shift</strong> (recommended). The shift is the one running when the item is collected. During a handover overlap, staff are asked which shift they are on (or a double shift), so the outgoing shift is never flagged overdue during handover. If no shift covers that moment, the hours below are used.</span></label>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label htmlFor="hours" className="label">Hours (the rule above, and the fallback)</label>
              <input id="hours" name="hours" type="number" min={1} max={720} required defaultValue={facility.overdue_hours} disabled={!canEdit} className="field" /></div>
            <div><label htmlFor="grace" className="label">Grace period before it counts as overdue (minutes)</label>
              <input id="grace" name="grace" type="number" min={0} max={1440} required defaultValue={facility.grace_minutes} disabled={!canEdit} className="field" /></div>
          </div>
          <fieldset disabled={!canEdit}>
            <legend className="label">Shifts (leave a row empty to skip it; a shift can run overnight, like 23:00 to 07:15)</legend>
            {usingDefaults && (
              <Alert tone="info" className="mb-3">
                {saved.length === 0 ? "These are suggested timings, not your roster." : "Default timings restored in the form below."} AM 07:00 to 15:15, PM 15:00 to 23:15 and Night 23:00 to 07:15, each with a 15-minute handover overlap. Change them to match your facility, then press Save rules.
              </Alert>
            )}
            <div className="space-y-2">
              {Array.from({ length: SLOTS }, (_, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[1fr_8rem_8rem]">
                  <div><label htmlFor={`n${i}`} className="sr-only">Shift {i + 1} name</label><input id={`n${i}`} name={`name${i}`} maxLength={40} placeholder={`Shift ${i + 1} name, e.g. Day`} defaultValue={shifts[i]?.name ?? ""} className="field" /></div>
                  <div><label htmlFor={`s${i}`} className="sr-only">Shift {i + 1} starts</label><input id={`s${i}`} name={`start${i}`} type="time" defaultValue={shifts[i]?.start ?? ""} className="field" /></div>
                  <div><label htmlFor={`e${i}`} className="sr-only">Shift {i + 1} ends</label><input id={`e${i}`} name={`end${i}`} type="time" defaultValue={shifts[i]?.end ?? ""} className="field" /></div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-sm text-slate-600">Columns: name, starts, ends. Shifts may overlap by up to 2 hours for a handover (at most two at once). Changing these only affects equipment collected from now on.</p>
            {canEdit && !usingDefaults && <p className="mt-2 text-sm"><a className="underline" href="/manage/settings?defaults=1">Restore default timings</a> (fills the form; nothing changes until you save)</p>}
          </fieldset>
          {canEdit && <SubmitButton pendingText="Saving…">Save rules</SubmitButton>}
        </form>
      </Card>

      <Card title="Alerts by email" className="mt-6">
        <Alert tone="warning" className="mb-3">Alerts are prepared and queued, but <strong>no emails are sent yet</strong>: sending starts once an email service is connected to AssetTap. Turning this on now means alerts are ready the day it is.</Alert>
        {!canEdit && <Alert tone="info" className="mb-3">Your role can see these settings but not change them.</Alert>}
        <form action={saveAlertSettingsAction} className="space-y-3">
          <fieldset className="space-y-3" disabled={!canEdit}>
            <label className="flex items-start gap-2"><input type="checkbox" name="enabled" defaultChecked={facility.alerts_enabled} className="mt-1.5 h-4 w-4" />
              <span><strong>Tell managers when equipment is overdue, a fault is reported or an inspection is due.</strong> Owners and administrators, and facility managers for their own facility, are told once per item.</span></label>
            <div className="max-w-xs"><label htmlFor="escalate" className="label">Tell the owners too if it is still out after (minutes)</label>
              <input id="escalate" name="escalate" type="number" min={5} max={10080} required defaultValue={facility.escalate_after_minutes} className="field" /></div>
          </fieldset>
          {canEdit && <SubmitButton pendingText="Saving…">Save alert settings</SubmitButton>}
        </form>
      </Card>

      <Card title="Automatic missing equipment" className="mt-6">
        {!canEdit && <Alert tone="info" className="mb-3">Your role can see this setting but not change it.</Alert>}
        <form action={saveAutoMissingAction} className="space-y-3">
          <fieldset className="max-w-sm" disabled={!canEdit}>
            <label htmlFor="autoMissing" className="label">Mark an item missing when it is still out this many days after its due time (leave blank for never)</label>
            <input id="autoMissing" name="days" type="number" min={1} max={90} defaultValue={facility.auto_missing_days ?? ""} className="field" />
            <p className="mt-1 text-sm text-slate-600">Off by default. The item&apos;s holding is closed, the history keeps who last had it, and staff can&apos;t collect it until a manager records it as found.</p>
          </fieldset>
          {canEdit && <SubmitButton pendingText="Saving…">Save</SubmitButton>}
        </form>
      </Card>

      <Card title="Badge sign-in" className="mt-6">
        {!can("manage_facilities") && <Alert tone="info" className="mb-3">Only an owner or administrator can change this.</Alert>}
        <form action={setBadgeSigninAction} className="space-y-3">
          <fieldset className="space-y-2" disabled={!can("manage_facilities")}>
            <label className="flex items-start gap-2"><input type="checkbox" name="enabled" defaultChecked={facility.badge_signin} className="mt-1.5 h-4 w-4" />
              <span><strong>Let staff tap a badge (NFC card or fob) to say who they are.</strong> It replaces typing the Employee ID. The 6-digit PIN is still needed every time, so a lost or copied badge on its own gets no one anything.</span></label>
            <p className="text-sm text-slate-600">To use it: switch it on here, plug a USB card reader into each shared tablet (or use an Android phone), then give each person a badge on the Staff page. Remove a lost badge there and it stops working at once. Off by default.</p>
          </fieldset>
          {can("manage_facilities") && <SubmitButton pendingText="Saving…">Save badge sign-in</SubmitButton>}
        </form>
      </Card>

      <Card title="Your own email choices" className="mt-6">
        <p className="mb-3 text-sm text-slate-700">These only choose which alerts <em>you</em> get. Who is eligible, and whether a facility sends alerts at all, is set above and by your role. Safety quarantines are always sent to managers.</p>
        <form action={saveNotificationPrefsAction} className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="sr-only">Alerts to email me</legend>
            {PERSONAL_ALERT_KINDS.map((k) => (
              <label key={k.kind} className="flex items-start gap-2"><input type="checkbox" name={k.kind} defaultChecked={pref(k.kind)} className="mt-1.5 h-4 w-4" />
                <span>{k.label}<span className="block text-sm text-slate-600">{k.hint}</span></span></label>
            ))}
          </fieldset>
          <SubmitButton pendingText="Saving…">Save my choices</SubmitButton>
        </form>
      </Card>
    </>
  );
}
