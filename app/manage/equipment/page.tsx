import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AddPhoneForm, AllocationForm, BayForm, CancelReservationForm, ClearBayForm, DockForm, EditPhoneForm, PhoneStateForm, PoolForm, RemoveRoleForm, ReplacePhoneForm,
  ResolveForm, RoleForm, SettingsForm, TempAssignForm, TempRevokeForm, type PhoneRow, type RoleOption,
  BulkAllocationForm,
} from "@/components/EquipmentForms";
import { Badge, type Tone } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Equipment allocation" };

type Phone = PhoneRow & {
  allocation: string; out_of_service_reason: string | null; bay: { dock: string; bay_no: number } | null;
  holder: { name: string; since: string; due_at: string | null } | null;
  reservation: { id: string; status: string; staff_name: string; expires_at: string } | null;
  temp: { id: string; staff_name: string; ends_at: string; reason: string | null } | null;
};
type Pool = { id: string; name: string; is_open: boolean; active: boolean; role_ids: string[]; roles: string[]; phone_count: number; available_count: number };
type Dock = { id: string; name: string; capacity: number; bays: { bay_no: number; asset_id: string | null; asset_name: string | null }[] };
type Reservation = { id: string; status: string; policy: string; staff_name: string; asset_name: string; created_at: string; expires_at: string; close_reason: string | null };
type Overview = {
  settings: { reservation_seconds: number; manual_phone_selection: boolean; return_reminder_minutes: number; require_hardware_ready: boolean; min_battery_pct: number | null };
  phones: Phone[]; pools: Pool[]; docks: Dock[]; reservations: Reservation[];
};
type Role = RoleOption & { key: string; staff_count: number };
type StaffRoles = { staff_id: string; name: string; roles: { assignment_id: string; label: string; assignment: string; ends_at: string | null; live: boolean }[] }[];
type History = { changes: { at: string; action: string; by: string | null; detail: string | null }[]; events: { at: string; type: string; source: string; asset_name: string | null; staff_name: string | null }[] };

const STATE_LABEL: Record<string, string> = {
  available: "Available", held: "In use", reserved: "Reserved", faulty: "Faulty", out_of_service: "Out of service", missing: "Missing",
  inspection_blocked: "Inspection overdue", retired: "Retired", needs_reconciliation: "Needs a check",
};
const STATE_TONE: Record<string, Tone> = { available: "success", held: "info", reserved: "info", faulty: "danger", out_of_service: "warning", missing: "danger", inspection_blocked: "warning", needs_reconciliation: "danger" };
const RES_TONE: Record<string, Tone> = { reserved: "info", consumed: "success", cancelled: "neutral", expired: "neutral", needs_reconciliation: "danger", reconciled: "neutral" };

export default async function EquipmentPage() {
  const { supabase, can, facility } = await getManagerContext();
  if (!can("manage_allocation")) redirect("/manage");
  const [ov, hw, rolesRes, staffRolesRes, hist] = await Promise.all([
    supabase.rpc("dock_overview", { p_facility: facility.id }),
    supabase.rpc("dock_hardware_overview", { p_facility: facility.id }),
    supabase.rpc("dock_roles_list", { p_facility: facility.id }),
    supabase.rpc("dock_staff_roles", { p_facility: facility.id }),
    supabase.rpc("dock_history", { p_facility: facility.id, p_limit: 40 }),
  ]);
  if (ov.error || !ov.data) {
    return <p role="alert" className="card border-red-300 text-red-800">Equipment allocation couldn&apos;t be loaded. Please refresh, or try again in a moment.</p>;
  }
  const o = ov.data as unknown as Overview;
  const hardware = (hw.data ?? { docks: [], phones: [] }) as unknown as {
    docks: { id: string; model: string; bays: { handset_type: string | null; asset_id: string | null }[] }[];
    phones: { id: string; handset_type: string | null; in_dock: boolean }[];
  };
  // A phone may be offered for a dock only if its handset type fits: DECT for DECT, Android for Android, and the same type as the others in a generic dock.
  // (The database enforces this too; this keeps people from choosing something that would be refused.)
  const phonesForDock = (dockId: string) => {
    const d = hardware.docks.find((x) => x.id === dockId);
    const types = new Map(hardware.phones.map((p) => [p.id, p]));
    const others = (d?.bays ?? []).filter((b) => b.asset_id);
    return o.phones.filter((p) => {
      const hp = types.get(p.id);
      if (!hp || hp.in_dock) return false;
      if (d && d.model !== "generic") return hp.handset_type === d.model;
      return others.every((b) => b.handset_type === hp.handset_type);
    }).map((p) => ({ id: p.id, name: p.name }));
  };
  const roles = ((rolesRes.data ?? []) as unknown as Role[]).map((r) => ({ ...r, group: (r as unknown as { group: string }).group }));
  const people = (staffRolesRes.data ?? []) as unknown as StaffRoles;
  const staff = people.map((s) => ({ id: s.staff_id, name: s.name }));
  const h = (hist.data ?? { changes: [], events: [] }) as unknown as History;
  const tz = facility.timezone;
  const poolOptions = o.pools.map((p) => ({ id: p.id, name: p.name, active: p.active }));
  const needsCheck = o.reservations.filter((r) => r.status === "needs_reconciliation");
  const live = o.reservations.filter((r) => r.status === "reserved");
  const roleGroups = [...new Set(roles.map((r) => r.group))];

  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Equipment allocation</h1>
      <p className="mb-4 max-w-3xl text-slate-700">
        Decide which phone goes to whom. Only PCAs are given a random phone from a shared pool. Everyone else is given the phone assigned to them or to their role, and is told to contact their manager if it is not available.
        Changes apply to the next request: anyone already holding a phone keeps it, and every change is recorded with your name and the reason.
      </p>
      <p className="mb-4"><Link className="btn btn-secondary" href="/manage/equipment/hardware">Dock hardware, stations, emergency handover and who is what</Link></p>

      {needsCheck.length > 0 && (
        <section aria-labelledby="needs-check" className="card mb-4 border-2 border-red-400">
          <h2 id="needs-check" className="font-semibold">Needs a manager&apos;s check ({needsCheck.length})</h2>
          <p className="text-sm text-slate-700">The dock reported something unexpected. Check the phone, then mark it as checked.</p>
          <ul className="mt-2 space-y-2">
            {needsCheck.map((r) => (
              <li key={r.id} className="space-y-1"><p><strong>{r.asset_name}</strong> for {r.staff_name}{r.close_reason ? `: ${r.close_reason}` : ""}</p><ResolveForm reservationId={r.id} /></li>
            ))}
          </ul>
        </section>
      )}

      {live.length > 0 && (
        <section aria-labelledby="live-res" className="card mb-4">
          <h2 id="live-res" className="font-semibold">Reserved right now ({live.length})</h2>
          <ul className="mt-2 space-y-2">
            {live.map((r) => (
              <li key={r.id} className="space-y-1"><p><strong>{r.asset_name}</strong> held for {r.staff_name} until {formatInTimeZone(r.expires_at, tz)}. A reservation is a short hold, not a checkout.</p><CancelReservationForm reservationId={r.id} /></li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="phones" className="mt-6">
        <h2 id="phones" className="mb-3 text-xl font-semibold">Phones ({o.phones.length})</h2>
        {o.phones.length === 0 && <p className="card text-slate-700">No phones yet. Add the first one below.</p>}
        <ul className="grid gap-3">
          {o.phones.map((p) => (
            <li key={p.id} className="card space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-lg font-semibold">{p.name}{p.extension ? <span className="ml-2 font-mono text-sm font-normal text-slate-700">ext {p.extension}</span> : null}{p.phone_number ? <span className="ml-2 font-mono text-sm font-normal text-slate-700">{p.phone_number}</span> : null}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2">
                    <Badge tone={STATE_TONE[p.state] ?? "neutral"}>{STATE_LABEL[p.state] ?? p.state}</Badge>
                    <span className="text-slate-700">{p.allocation}</span>
                    {p.bay && <span className="text-slate-700">{p.bay.dock}, bay {p.bay.bay_no}</span>}
                  </p>
                  {p.holder && <p className="text-sm text-slate-700">With {p.holder.name} since {formatInTimeZone(p.holder.since, tz)}</p>}
                  {p.reservation && <p className="text-sm text-slate-700">Reserved for {p.reservation.staff_name} until {formatInTimeZone(p.reservation.expires_at, tz)}</p>}
                  {p.temp && <p className="text-sm text-slate-700">Temporarily with {p.temp.staff_name} until {formatInTimeZone(p.temp.ends_at, tz)}</p>}
                  {p.out_of_service_reason && <p className="text-sm text-slate-700">Out of service: {p.out_of_service_reason}</p>}
                  {p.description && <p className="text-sm text-slate-600">{p.description}</p>}
                </div>
              </div>
              <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">Who it is for</summary><div className="mt-2"><AllocationForm p={p} roles={roles} pools={poolOptions} staff={staff} /></div></details>
              <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">Edit number, extension, name</summary><div className="mt-2"><EditPhoneForm p={p} /></div></details>
              <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">Lend it for a while</summary><div className="mt-2 space-y-2"><TempAssignForm p={p} staff={staff} />{p.temp && <TempRevokeForm tempId={p.temp.id} />}</div></details>
              <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">Faulty, out of service, retire</summary><div className="mt-2"><PhoneStateForm p={p} /></div></details>
              <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">Replace the handset</summary><div className="mt-2"><ReplacePhoneForm p={p} /></div></details>
            </li>
          ))}
        </ul>
        <details className="card mt-3" open={o.phones.length === 0}><summary className="cursor-pointer font-semibold">Add a phone</summary><div className="mt-2"><AddPhoneForm /></div></details>
        {o.phones.length > 1 && (
          <details className="card mt-3"><summary className="cursor-pointer font-semibold">Allocate several phones at once (by designation)</summary>
            <div className="mt-2"><BulkAllocationForm phones={o.phones.filter((p) => p.status !== "retired").map((p) => ({ id: p.id, name: p.name, extension: p.extension, allocation: p.allocation }))} roles={roles} pools={poolOptions} /></div>
          </details>
        )}
      </section>

      <section aria-labelledby="pools" className="mt-8">
        <h2 id="pools" className="mb-3 text-xl font-semibold">Shared pools ({o.pools.length})</h2>
        <p className="mb-2 max-w-3xl text-slate-700">A pool is a group of phones that PCAs share. Each PCA request gets a free phone chosen at random, never one assigned to someone else, never one in use, faulty or out of service. Other roles are never given a pool phone.</p>
        <ul className="grid gap-3">
          {o.pools.map((p) => (
            <li key={p.id} className="card space-y-2">
              <p className="font-semibold">{p.name} {!p.active && <Badge tone="warning">Off</Badge>} {p.is_open && <Badge tone="info">Open to everyone</Badge>}</p>
              <p className="text-sm text-slate-700">{p.available_count} of {p.phone_count} phones free. Used by: {p.is_open ? "everyone" : p.roles.join(", ") || "no roles yet"}</p>
              <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">Change this pool</summary><div className="mt-2"><PoolForm pool={p} roles={roles} /></div></details>
            </li>
          ))}
        </ul>
        <details className="card mt-3" open={o.pools.length === 0}><summary className="cursor-pointer font-semibold">Create a pool</summary><div className="mt-2"><PoolForm roles={roles} /></div></details>
      </section>

      <section aria-labelledby="roles" className="mt-8">
        <h2 id="roles" className="mb-1 text-xl font-semibold">Job roles</h2>
        <p className="mb-3 max-w-3xl text-slate-700">Aged-care roles are pre-loaded and grouped. <strong>Professional</strong> roles say what someone is (RN, PCA). <strong>Operational</strong> roles say what they are doing (Team Leader, After-hours Coordinator). A role only decides which phone someone gets. It never gives access to manager screens.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {roleGroups.map((g) => (
            <details key={g} className="card"><summary className="cursor-pointer font-semibold">{g}</summary>
              <ul className="mt-2 space-y-1">{roles.filter((r) => r.group === g).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2"><span>{r.label}</span><Badge tone={r.kind === "operational" ? "info" : "neutral"}>{r.kind === "operational" ? "Operational" : "Professional"}</Badge>{r.staff_count > 0 && <span className="text-sm text-slate-600">{r.staff_count} staff</span>}</li>
              ))}</ul>
            </details>
          ))}
        </div>
        <details className="card mt-3"><summary className="cursor-pointer font-semibold">Add your own role</summary><div className="mt-2"><RoleForm /></div></details>
        <p className="card mt-3">To set someone&apos;s professional designation or an acting responsibility (with its start and end), or to import them from a spreadsheet, use <Link className="underline" href="/manage/equipment/hardware">Dock hardware and who is what</Link>.</p>
        <details className="card mt-3"><summary className="cursor-pointer font-semibold">Who has which role ({people.filter((p) => p.roles.length).length} of {people.length})</summary>
          <ul className="mt-2 space-y-2">
            {people.map((p) => (
              <li key={p.staff_id}>
                <p className="font-medium">{p.name}</p>
                {p.roles.length === 0 ? <p className="text-sm text-slate-600">No role yet</p> : (
                  <ul className="ml-4 list-disc">
                    {p.roles.map((r) => (
                      <li key={r.assignment_id} className="space-y-1">{r.label} ({r.assignment === "acting" ? "acting" : "professional"}{r.ends_at ? `, until ${formatInTimeZone(r.ends_at, tz)}` : ""}){!r.live && " not active"}<RemoveRoleForm assignmentId={r.assignment_id} label={r.label} /></li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </details>
      </section>

      <section aria-labelledby="docks" className="mt-8">
        <h2 id="docks" className="mb-1 text-xl font-semibold">Docks and compartments</h2>
        <p className="mb-3 max-w-3xl text-slate-700">Record where each phone lives. One phone per compartment, and a dock holds only DECT handsets or only Android phones. Without a registered controller this is only a record: it needs no dock hardware and never limits how many phones your plan allows.</p>
        <ul className="grid gap-3">
          {o.docks.map((d) => (
            <li key={d.id} className="card space-y-2">
              <p className="font-semibold">{d.name} ({d.capacity} compartments)</p>
              <ul className="grid gap-1 sm:grid-cols-2">
                {d.bays.map((b) => (
                  <li key={b.bay_no} className="space-y-1">Bay {b.bay_no}: {b.asset_name ?? <span className="text-slate-600">empty</span>}{b.asset_id && <ClearBayForm dockId={d.id} bay={b.bay_no} />}</li>
                ))}
              </ul>
              <BayForm dockId={d.id} phones={phonesForDock(d.id)} />
            </li>
          ))}
        </ul>
        <details className="card mt-3"><summary className="cursor-pointer font-semibold">Add a dock</summary><div className="mt-2"><DockForm /></div></details>
      </section>

      <section aria-labelledby="settings" className="mt-8">
        <h2 id="settings" className="mb-3 text-xl font-semibold">Settings</h2>
        <div className="card"><SettingsForm s={o.settings} /></div>
      </section>

      <section aria-labelledby="hist" className="mt-8">
        <h2 id="hist" className="mb-3 text-xl font-semibold">Recent reservations</h2>
        {o.reservations.length === 0 ? <p className="card text-slate-700">No requests yet.</p> : (
          <ul className="grid gap-2">
            {o.reservations.map((r) => (
              <li key={r.id} className="card flex flex-wrap items-center gap-2"><Badge tone={RES_TONE[r.status] ?? "neutral"}>{r.status.replace("_", " ")}</Badge><span><strong>{r.asset_name}</strong> for {r.staff_name}, {formatInTimeZone(r.created_at, tz)}{r.close_reason ? `. ${r.close_reason}` : ""}</span></li>
            ))}
          </ul>
        )}
        <h2 className="mb-3 mt-6 text-xl font-semibold">Recent changes</h2>
        {h.changes.length === 0 ? <p className="card text-slate-700">No changes yet.</p> : (
          <ul className="grid gap-2">
            {h.changes.map((c, i) => (
              <li key={i} className="card"><span className="text-sm text-slate-600">{formatInTimeZone(c.at, tz)}{c.by ? `, ${c.by}` : ""}</span><br />{c.detail}</li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
