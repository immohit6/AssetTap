import type { Metadata } from "next";
import Link from "next/link";
import { BadgeField } from "@/components/BadgeField";
import { AddStaffForm, SetDesignationForm, SetupCodeForm } from "@/components/ManageForms";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Badge, type Tone } from "@/components/ui";
import { getManagerContext, getPinStatus } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";
import { loadStaffPasskeys, passkeysOffered } from "@/lib/staff-passkeys-manager";
import { anonymiseStaffAction, assignStaffAction, clearPinLockoutAction, registerBadgeAction, removeBadgeAction, revokeStaffPasskeysAction, setStaffActiveAction, unlockStaffAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff" };

type Person = { id: string; employee_ref: string | null; credential_state: "legacy" | "setup_pending" | "active"; setup_expires_at: string | null; badge_set_at: string | null };

function signInState(p: Person | undefined, tz: string): { label: string; tone: Tone; needsId: boolean; action: string } {
  if (!p || !p.employee_ref) return { label: "Needs an Employee ID", tone: "warning", needsId: true, action: "Add ID and create setup code" };
  if (p.credential_state === "active") return { label: "Can sign in", tone: "success", needsId: false, action: "Reset PIN (new setup code)" };
  if (p.credential_state === "legacy") return { label: "Needs to set up a PIN (old sign-in switched off)", tone: "warning", needsId: false, action: "Create setup code" };
  const expired = !p.setup_expires_at || new Date(p.setup_expires_at) < new Date();
  return { label: expired ? "Setup code expired" : `Waiting to set up a PIN (code valid until ${formatInTimeZone(p.setup_expires_at!, tz)})`, tone: expired ? "warning" : "info", needsId: false, action: "New setup code" };
}

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, can, facility, facilities } = await getManagerContext();
  const canManage = can("manage_staff");
  const canUnlock = can("unlock_pin");
  const showPasskeys = canManage && passkeysOffered();
  // Independent lookups run side by side, not one after the other
  const canAllocate = can("manage_allocation");
  const [pin, { data }, { data: peopleData }, passkeys, rolesRes, staffRolesRes] = await Promise.all([
    getPinStatus(),
    supabase.from("staff").select("id, display_name, active, person_id").eq("facility_id", facility.id).order("active", { ascending: false }).order("display_name"),
    supabase.from("people").select("id, employee_ref, credential_state, setup_expires_at, badge_set_at").range(0, 4999),
    showPasskeys ? loadStaffPasskeys(supabase, facility.id) : [],
    canAllocate ? supabase.rpc("dock_roles_list", { p_facility: facility.id }) : Promise.resolve({ data: null }),
    canAllocate ? supabase.rpc("dock_staff_roles", { p_facility: facility.id }) : Promise.resolve({ data: null }),
  ]);
  // Professional designations (a person's job). Acting responsibilities are shown too, but are set elsewhere.
  const designations = ((rolesRes.data ?? []) as unknown as { id: string; label: string; group: string; kind: string; active: boolean }[])
    .filter((r) => r.active && r.kind === "professional").map((r) => ({ id: r.id, label: r.label, group: r.group }));
  const roleRows = (staffRolesRes.data ?? []) as unknown as { staff_id: string; roles: { label: string; assignment: string; live: boolean }[] }[];
  const rolesByStaff = new Map(roleRows.map((r) => [r.staff_id, r.roles]));
  const missingDesignation = canAllocate ? (data ?? []).filter((x) => x.active && !(rolesByStaff.get(x.id) ?? []).some((r) => r.assignment === "primary")).length : 0;
  const staff = data ?? [];
  const people = new Map((peopleData ?? []).map((p) => [p.id as string, p as Person]));
  const passkeyCounts = new Map(passkeys.map((p) => [p.staff_id, p.active_passkeys]));
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Staff</h1>
      <p className="mb-4 max-w-3xl text-slate-700">Staff don&apos;t need an account. They sign in with their Employee ID (who they are) and their own 6-digit PIN (proof it is them). You give each person a one-time setup code and they choose their PIN; PINs can&apos;t be looked up, only reset. If badge sign-in is switched on (Settings), people can also tap a staff badge to say who they are: the PIN is still needed.</p>
      <Flash ok={sp.ok} error={sp.error} />
      {pin.failed_24h > 0 && (
        <section aria-labelledby="pinsec" className={`card mb-4 ${pin.alert ? "border-red-600" : "border-amber-500"}`}>
          <h2 id="pinsec" className="font-semibold">{pin.alert ? "Many wrong sign-in attempts" : "Wrong sign-in attempts"}</h2>
          <p className="text-slate-700">
            {pin.failed_24h} wrong {pin.failed_24h === 1 ? "attempt" : "attempts"} in the last 24 hours ({pin.failed_15m} in the last 15 minutes).
            {" "}Staff can still collect and return: a person who keeps getting it wrong, or a place that keeps guessing, is blocked for 15 minutes automatically.
            {pin.alert ? " This is unusually high. If it wasn't staff mistyping, someone may be guessing: reset the PIN of anyone you're worried about." : ""}
          </p>
          {canUnlock && <form action={clearPinLockoutAction} className="mt-2">
            <SubmitButton className="btn btn-secondary min-h-10" pendingText="Clearing…">Clear the count and unblock everyone</SubmitButton>
          </form>}
        </section>
      )}
      {canManage && <p className="mb-3"><Link className="btn btn-secondary" href="/manage/staff/import">Import many from a spreadsheet</Link></p>}
      {canManage && <AddStaffForm designations={canAllocate && designations.length > 0 ? designations : undefined} />}
      {canAllocate && missingDesignation > 0 && (
        <p className="card mt-3 border-amber-300 bg-amber-50 text-amber-900" role="status">
          {missingDesignation} {missingDesignation === 1 ? "person has" : "people have"} no designation yet. Phones set aside by job role can&apos;t be collected by them until you set one under <Link className="underline" href="/manage/equipment/hardware">Dock hardware and who is what</Link>.
        </p>
      )}
      <h2 className="mb-3 mt-8 text-xl font-semibold">Everyone ({staff.length})</h2>
      {showPasskeys && <p className="mb-3 max-w-3xl text-sm text-slate-700">Use this for a lost phone or someone who has left. They can still sign in with their Employee ID and PIN.</p>}
      {staff.length === 0 ? <p className="card text-slate-700">No staff yet. Add the first person above.</p> : (
        <ul className="grid gap-3">
          {staff.map((s) => {
            const person = people.get(s.person_id as string);
            const st = signInState(person, facility.timezone);
            const passkeyCount = passkeyCounts.get(s.id);
            return (
              <li key={s.id} className="card flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="wrap-anywhere text-lg font-semibold">{s.display_name}{person?.employee_ref && <span className="ml-2 font-mono text-sm font-normal text-slate-600">ID {person.employee_ref}</span>}</p>
                  {canAllocate && s.active && (() => { const primary = (rolesByStaff.get(s.id) ?? []).find((r) => r.assignment === "primary"); return <p className="mt-1 text-sm text-slate-700"><strong>Designation</strong> · {primary ? primary.label : "None yet"}</p>; })()}
                  {s.active ? <p className="mt-1 flex flex-wrap gap-2"><Badge tone={st.tone}>{st.label}</Badge>{person?.badge_set_at && <Badge tone="info">Has a badge</Badge>}</p> : <p className="text-slate-600">Deactivated: can&apos;t sign in</p>}
                  {showPasskeys && <p className="mt-2 text-sm text-slate-700"><strong>Passkeys</strong> · {passkeyCount === undefined ? "Count unavailable" : `${passkeyCount} active`}</p>}
                </div>
                {canManage && <div className="flex flex-wrap items-start gap-2">
                  {canAllocate && s.active && designations.length > 0 && (() => {
                    const current = (rolesByStaff.get(s.id) ?? []).find((r) => r.assignment === "primary");
                    return (
                      <details className="min-w-0 max-w-full rounded-lg border border-slate-300 px-2">
                        <summary className="min-h-11 cursor-pointer content-center font-medium">{current ? "Change designation" : "Set designation"}<span className="sr-only"> for {s.display_name}</span></summary>
                        <SetDesignationForm staffId={s.id} name={s.display_name} designations={designations} currentId={designations.find((d) => d.label === current?.label)?.id} />
                      </details>
                    );
                  })()}
                  {showPasskeys && person?.employee_ref && passkeyCount !== 0 && (
                    <details className="min-w-0 max-w-full rounded-lg border border-slate-300 px-2">
                      <summary className="min-h-11 cursor-pointer content-center font-medium">Switch off passkeys<span className="sr-only"> for {s.display_name}</span></summary>
                      <form action={revokeStaffPasskeysAction} className="max-w-xs space-y-2 pb-2">
                        <input type="hidden" name="staffId" value={s.id} />
                        <p className="wrap-anywhere text-sm text-slate-700">Switch off all passkeys for <strong>{s.display_name}</strong>? This applies at every facility they work at. They can still use their Employee ID and PIN wherever they have access.</p>
                        <SubmitButton className="btn btn-danger" pendingText="Switching off…">Confirm switch off</SubmitButton>
                      </form>
                    </details>
                  )}
                  {!s.active && person?.employee_ref && (
                    <details className="rounded-lg border border-slate-300 p-2">
                      <summary className="cursor-pointer font-medium">Remove their details</summary>
                      <form action={anonymiseStaffAction} className="mt-2 max-w-xs space-y-2">
                        <input type="hidden" name="staffId" value={s.id} />
                        <p className="text-sm text-slate-700">Removes this person&apos;s name and Employee ID everywhere, for a privacy or correction request. The equipment history stays, shown as &quot;Former staff member&quot;. <strong>This cannot be undone.</strong></p>
                        <SubmitButton className="btn btn-danger min-h-10" pendingText="Removing…">Remove name and ID</SubmitButton>
                      </form>
                    </details>
                  )}
                  {s.active && <SetupCodeForm staffId={s.id} displayName={s.display_name} needsId={st.needsId} label={st.action} />}
                  {s.active && person?.employee_ref && (
                    <details className="rounded-lg border border-slate-300 p-2">
                      <summary className="cursor-pointer font-medium">{person.badge_set_at ? "Badge" : "Give a badge"}</summary>
                      <div className="mt-2 max-w-xs space-y-3">
                        {!facility.badge_signin && <p className="text-sm text-amber-800">Badge sign-in is switched off for this facility, so a registered badge does nothing yet. An owner or administrator can switch it on under Settings.</p>}
                        <form action={registerBadgeAction} className="space-y-2">
                          <input type="hidden" name="staffId" value={s.id} />
                          <BadgeField id={`badge-${s.id}`} />
                          <SubmitButton className="btn btn-secondary min-h-10" pendingText="Saving…">{person.badge_set_at ? "Replace badge" : "Save badge"}</SubmitButton>
                        </form>
                        {person.badge_set_at && (
                          <form action={removeBadgeAction} className="space-y-1">
                            <input type="hidden" name="staffId" value={s.id} />
                            <p className="text-sm text-slate-700">Lost or stolen? This switches the badge off straight away.</p>
                            <SubmitButton className="btn btn-danger min-h-10" pendingText="Removing…">Remove badge</SubmitButton>
                          </form>
                        )}
                      </div>
                    </details>
                  )}
                  {s.active && facilities.length > 1 && (
                    <details className="rounded-lg border border-slate-300 p-2">
                      <summary className="cursor-pointer font-medium">Also works at…</summary>
                      <form action={assignStaffAction} className="mt-2 flex max-w-xs flex-col gap-2">
                        <input type="hidden" name="staffId" value={s.id} />
                        <label htmlFor={`fac-${s.id}`} className="label">Add {s.display_name} to another facility (same Employee ID and PIN)</label>
                        <select id={`fac-${s.id}`} name="facilityId" required className="field" defaultValue="">
                          <option value="" disabled>Choose a facility</option>
                          {facilities.filter((f) => f.id !== facility.id).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                        </select>
                        <SubmitButton className="btn btn-secondary min-h-10" pendingText="Adding…">Add to facility</SubmitButton>
                      </form>
                    </details>
                  )}
                  {s.active && canUnlock && person?.credential_state === "active" && (
                    <form action={unlockStaffAction}><input type="hidden" name="staffId" value={s.id} /><SubmitButton className="btn btn-secondary min-h-10" pendingText="…">Unblock</SubmitButton></form>
                  )}
                  <form action={setStaffActiveAction}>
                    <input type="hidden" name="staffId" value={s.id} /><input type="hidden" name="active" value={String(!s.active)} />
                    <SubmitButton className="btn btn-secondary min-h-10" pendingText="…">{s.active ? "Deactivate" : "Reactivate"}</SubmitButton>
                  </form>
                </div>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
