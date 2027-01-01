import type { Metadata } from "next";
import { PERSONAL_ALERT_KINDS } from "@/lib/notification-kinds";
import { Flash } from "@/components/Flash";
import { ShiftCollectionPolicy, ShiftRulesEditor } from "@/components/ShiftRulesEditor";
import { storedClockTime } from "@/components/shift-schedule";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Card, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { saveAlertSettingsAction, saveAutoMissingAction, saveAlertRoutesAction, saveMarketingChoiceAction, saveNotificationPrefsAction, setBadgeSigninAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; detail?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can } = await getManagerContext();
  const { data, error: shiftsError } = await supabase.from("shifts").select("name, starts_at, ends_at").eq("facility_id", facility.id).order("starts_at");
  const rules = {
    dueRule: facility.due_rule,
    hours: facility.overdue_hours,
    grace: facility.grace_minutes,
    shifts: (data ?? []).map(s => ({ name: String(s.name), start: storedClockTime(String(s.starts_at)), end: storedClockTime(String(s.ends_at)) })),
  };
  const canEdit = can("manage_shifts");
  // Who gets which alerts: only for people who may change this facility's alert settings. If it cannot be read, the card says so instead of breaking Settings.
  const routingRes = canEdit ? await supabase.rpc("facility_alert_routing", { p_facility_id: facility.id }) : null;
  const routing = (routingRes?.data ?? null) as { managers: { user_id: string; email: string; role: string }[]; routes: Record<string, string[]> } | null;
  const { data: prefRows } = await supabase.from("notification_prefs").select("kind, enabled");
  const pref = (kind: string) => (prefRows ?? []).find((p) => p.kind === kind)?.enabled ?? true;
  // News and offers: if the status cannot be read (for example an older database), the card is left out rather than breaking Settings.
  const { data: marketing, error: marketingError } = await supabase.rpc("my_marketing_status");
  const newsOn = !marketingError && (marketing as { subscribed?: boolean } | null)?.subscribed === true;

  return (
    <>
      <PageHeader title="Settings" intro={`Rules for ${facility.name}. Times are in ${facility.timezone}.`} />
      <Flash ok={sp.ok} error={sp.error} />
      {sp.error === "rules_invalid" && sp.detail && <Alert tone="danger" className="mb-4">{sp.detail}</Alert>}
      {shiftsError ? (
        <Alert tone="danger" title="Shift rules could not be loaded">Refresh the page to try again.</Alert>
      ) : <ShiftRulesEditor key={JSON.stringify([facility.id, rules])} saved={rules} canEdit={canEdit} timezone={facility.timezone} />}

      <ShiftCollectionPolicy key={JSON.stringify([facility.id, facility.early_collect_minutes, facility.out_of_shift_policy])}
        initialEarly={facility.early_collect_minutes} initialPolicy={facility.out_of_shift_policy} hours={facility.overdue_hours} canEdit={canEdit} />

      <Card title="Alerts by email" className="mt-6">
        <Alert tone="warning" className="mb-3">Alerts are prepared and queued, but <strong>no emails are sent yet</strong>: sending starts once an email service is connected to Asset Tap. Turning this on now means alerts are ready the day it is.</Alert>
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

      {canEdit && (
        <Card title="Who gets which alerts" className="mt-6">
          {routingRes?.error || !routing ? <Alert tone="warning">The list of managers could not be loaded. Refresh the page to try again.</Alert>
            : routing.managers.length < 2 ? <p className="text-sm text-slate-700">Only one person manages {facility.name}, so every alert goes to them. Add managers on the Team page, and then you can choose who gets which alerts.</p>
            : (
              <form action={saveAlertRoutesAction} className="space-y-4">
                <p className="text-sm text-slate-700">
                  By default every alert goes to everyone who manages {facility.name}. To send a kind of alert to particular people only, tick them. Leave a kind with nobody ticked to keep the default.
                  Everything stays visible in the app to every manager. Owners still get escalations, safety quarantines always reach every manager, and if nobody ticked can receive an alert it goes to everyone, as before.
                </p>
                {PERSONAL_ALERT_KINDS.map((k) => (
                  <fieldset key={k.kind} className="rounded-xl border border-slate-200 p-3">
                    <legend className="px-1 font-semibold">{k.label}</legend>
                    <p className="text-sm text-slate-600">{k.hint}</p>
                    <div className="mt-2 flex flex-wrap gap-x-5">
                      {routing.managers.map((m) => (
                        <label key={m.user_id} className="flex min-h-11 items-center gap-2">
                          <input type="checkbox" name={`route_${k.kind}`} value={m.user_id} defaultChecked={(routing.routes[k.kind] ?? []).includes(m.user_id)} className="h-5 w-5" />
                          <span>{m.email} <span className="text-sm text-slate-600">({m.role === "owner" ? "owner" : m.role === "org_admin" ? "administrator" : "facility manager"})</span></span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <SubmitButton pendingText="Saving…">Save who gets which alerts</SubmitButton>
              </form>
            )}
        </Card>
      )}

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

      {!marketingError && (
        <Card title="News and offers from Asset Tap" className="mt-6">
          <p className="mb-3 text-sm text-slate-700">
            Optional, and off unless you turn it on. Occasional news, tips and offers from Asset Tap, with an unsubscribe link in every email.
            It never changes the alerts above, and these emails are always sent whatever you choose here: security notices, billing and plan notices, and safety alerts.
          </p>
          <form action={saveMarketingChoiceAction} className="space-y-3">
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" name="news" defaultChecked={newsOn} className="h-5 w-5" /> Email me news and offers
            </label>
            <SubmitButton pendingText="Saving…">Save</SubmitButton>
          </form>
        </Card>
      )}
    </>
  );
}
