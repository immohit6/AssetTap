import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { RoleOption } from "@/components/EquipmentForms";
import {
  ActingForm, DesignationForm, EmergencyCustodyForm, EmergencyReturnForm, HandsetTypeForm, RegisterControllerForm, RevokeControllerForm, SetupRequiredForm,
  StationForm, TelemetryForm, UnsecureDockForm,
} from "@/components/HardwareForms";
import { Badge, type Tone } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { DOCK_MODEL_LABEL, TELEMETRY_LABEL } from "@/lib/dock";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dock hardware and stations" };

type Bay = { bay_no: number; asset_id: string | null; asset_name: string | null; handset_type: string | null; telemetry: string | null };
type DockRow = { id: string; name: string; model: string; capacity: number; secured: boolean; controller: { id: string; label: string; created_at: string; last_seen_at: string | null } | null; bays: Bay[] };
type Overview = {
  setup_required: boolean; fresh_seconds: number; docks: DockRow[];
  phones: { id: string; name: string; handset_type: string | null; in_dock: boolean; held: boolean }[];
  kiosks: { id: string; name: string; dock_id: string | null }[];
};
type Unmanaged = { required: boolean; phones: { id: string; name: string }[] };
type StaffRoles = { staff_id: string; name: string }[];
const TONE: Record<string, Tone> = { fresh: "success", not_applicable: "neutral", unknown: "warning", stale: "warning", not_present: "warning", offline: "danger", sensor_fault: "danger", door_lock_fault: "danger" };

export default async function HardwarePage() {
  const { supabase, can, facility } = await getManagerContext();
  if (!can("manage_allocation")) redirect("/manage");
  const [ov, un, st, rl] = await Promise.all([
    supabase.rpc("dock_hardware_overview", { p_facility: facility.id }),
    supabase.rpc("dock_unmanaged_phones", { p_facility: facility.id }),
    supabase.rpc("dock_staff_roles", { p_facility: facility.id }),
    supabase.rpc("dock_roles_list", { p_facility: facility.id }),
  ]);
  if (ov.error || !ov.data) return <p role="alert" className="card border-red-300 text-red-800">Dock hardware couldn&apos;t be loaded. Please refresh, or try again in a moment.</p>;
  const o = ov.data as unknown as Overview;
  const unmanaged = (un.data ?? { required: false, phones: [] }) as unknown as Unmanaged;
  const staff = ((st.data ?? []) as unknown as StaffRoles).map((s) => ({ id: s.staff_id, name: s.name }));
  const roles = (rl.data ?? []) as unknown as RoleOption[];
  const tz = facility.timezone;
  const docked = o.phones.filter((p) => p.in_dock);
  const docks = o.docks.map((d) => ({ id: d.id, name: `${d.name} (${DOCK_MODEL_LABEL[d.model] ?? d.model})` }));

  return (
    <>
      <p className="mb-2"><Link className="underline" href="/manage/equipment">← Equipment allocation</Link></p>
      <h1 className="mb-1 text-2xl font-bold">Dock hardware and stations</h1>
      <p className="mb-4 max-w-3xl text-slate-700">Which dock model each dock is, which controller speaks for it, which tablet serves which dock, and what to do when a dock cannot confirm. The physical dock design and its communication details are owned separately. This page only records and controls who may use what.</p>

      <section aria-labelledby="setup" className="card mb-6 space-y-2">
        <h2 id="setup" className="text-xl font-semibold">Phones must be set up before use</h2>
        <p className="max-w-3xl text-slate-700">When this is on, a phone with no allocation cannot be collected: staff see &ldquo;ask your manager&rdquo;. It is on automatically when the first dock is added. Turning it off lets anyone collect an unset-up phone, as before.</p>
        <SetupRequiredForm on={o.setup_required} />
        {unmanaged.phones.length > 0 ? (
          <div role="status" className="rounded-lg border-2 border-amber-500 bg-amber-50 p-3">
            <p className="font-semibold">{unmanaged.phones.length} phone{unmanaged.phones.length === 1 ? " is" : "s are"} not set up yet:</p>
            <p>{unmanaged.phones.map((p) => p.name).join(", ")}</p>
            <p className="text-sm text-slate-700">Set each one up under <Link className="underline" href="/manage/equipment">Equipment allocation</Link> → &ldquo;Who it is for&rdquo;.</p>
          </div>
        ) : <p className="text-emerald-800">Every phone is set up.</p>}
      </section>

      <section aria-labelledby="docks" className="mb-6">
        <h2 id="docks" className="mb-2 text-xl font-semibold">Docks ({o.docks.length})</h2>
        {o.docks.length === 0 && <p className="card text-slate-700">No docks yet. Add one on the Equipment allocation page.</p>}
        <ul className="grid gap-3">
          {o.docks.map((d) => (
            <li key={d.id} className="card space-y-2">
              <p className="text-lg font-semibold">{d.name} <Badge tone="info">{DOCK_MODEL_LABEL[d.model] ?? d.model}</Badge> <span className="text-sm font-normal text-slate-700">{d.capacity} compartments</span></p>
              {d.controller ? (
                <div className="space-y-1">
                  <p>Controller <strong>{d.controller.label}</strong>, registered {formatInTimeZone(d.controller.created_at, tz)}. {d.controller.last_seen_at ? `Last heard from ${formatInTimeZone(d.controller.last_seen_at, tz)}.` : "Not heard from yet."}</p>
                  <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">Revoke this controller</summary><div className="mt-2"><RevokeControllerForm controllerId={d.controller.id} /></div></details>
                </div>
              ) : d.secured ? (
                <div className="space-y-1">
                  <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-amber-900">This dock has no working controller, but it is still in secured use: its phones cannot be collected by scanning and are not offered automatically. Register a replacement controller below, or end secured use only if the dock has been taken away.</p>
                  <details className="rounded-lg border border-slate-300 p-2"><summary className="cursor-pointer font-medium">End secured use</summary><div className="mt-2"><UnsecureDockForm dockId={d.id} /></div></details>
                </div>
              ) : (
                <p className="text-slate-700">No controller yet. Without one, this dock is a record only and phones can still be collected by scanning.</p>
              )}
              <RegisterControllerForm dockId={d.id} hasController={!!d.controller} />
              <ul className="grid gap-1 sm:grid-cols-2">
                {d.bays.map((b) => (
                  <li key={b.bay_no} className="flex flex-wrap items-center gap-2">
                    <span>Bay {b.bay_no}: {b.asset_name ?? <span className="text-slate-600">empty</span>}</span>
                    {b.telemetry && b.telemetry !== "not_applicable" && <Badge tone={TONE[b.telemetry] ?? "neutral"}>{TELEMETRY_LABEL[b.telemetry] ?? b.telemetry}</Badge>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <p className="mt-2 max-w-3xl text-sm text-slate-700">A dock only ever holds one kind of handset. DECT and Android handsets are never mixed in one dock.</p>
      </section>

      <section aria-labelledby="types" className="mb-6">
        <h2 id="types" className="mb-2 text-xl font-semibold">Handset types</h2>
        {o.phones.length === 0 ? <p className="card text-slate-700">No phones yet.</p> : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {o.phones.map((p) => (
              <li key={p.id} className="card space-y-1"><p className="font-semibold">{p.name}</p>{p.in_dock && <p className="text-sm text-slate-700">In a dock. Take it out of its compartment to change its type.</p>}<HandsetTypeForm assetId={p.id} current={p.handset_type} locked={p.in_dock} /></li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="stations" className="mb-6">
        <h2 id="stations" className="mb-1 text-xl font-semibold">Stations</h2>
        <p className="mb-2 max-w-3xl text-slate-700">Tie a shared tablet to a dock so that tablet only hands out phones from that dock. A phone lent by a manager (Lend it for a while) can still be collected from any station.</p>
        {o.kiosks.length === 0 ? <p className="card text-slate-700">No tablets yet. Create one under Shared tablets.</p> : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {o.kiosks.map((k) => <li key={k.id} className="card space-y-1"><p className="font-semibold">{k.name}</p><StationForm kioskId={k.id} dockId={k.dock_id} docks={docks} /></li>)}
          </ul>
        )}
      </section>

      <section aria-labelledby="tele" className="mb-6 card space-y-2">
        <h2 id="tele" className="text-xl font-semibold">Dock reports</h2>
        <p className="max-w-3xl text-slate-700">A controlled dock must report that a phone is present, its door is closed and its lock is working. If the report is older than this, or unhealthy, the dock will not unlock for a person and staff are told to ask a manager.</p>
        <TelemetryForm seconds={o.fresh_seconds} />
      </section>

      <section aria-labelledby="emerg" className="mb-6 space-y-2">
        <h2 id="emerg" className="text-xl font-semibold">Emergency handover and return</h2>
        <p className="max-w-3xl text-slate-700">Use only when a controlled dock cannot confirm (power cut, network down, stuck door). A phone from a controlled dock cannot be collected by scanning, so this is the one recorded way around it. It needs a reason and is kept in the history with your name and what the dock reported.</p>
        <details className="card"><summary className="cursor-pointer font-semibold">Emergency handover</summary><div className="mt-2"><EmergencyCustodyForm phones={docked.filter((p) => !p.held).map((p) => ({ id: p.id, name: p.name }))} staff={staff} /></div></details>
        <details className="card"><summary className="cursor-pointer font-semibold">Emergency return</summary><div className="mt-2"><EmergencyReturnForm phones={docked.filter((p) => p.held).map((p) => ({ id: p.id, name: p.name }))} /></div></details>
      </section>

      <section aria-labelledby="roles" className="mb-6 space-y-2">
        <h2 id="roles" className="text-xl font-semibold">Who is what</h2>
        <p className="max-w-3xl text-slate-700">A <strong>professional designation</strong> is what someone is (PCA, RN, EN…). An <strong>acting responsibility</strong> is a temporary job such as Team Leader: it needs an end date and ends by itself. Staff cannot change either, and neither gives access to manager screens.</p>
        <p><Link className="underline" href="/manage/staff/import/roles">Import designations from a spreadsheet</Link></p>
        <details className="card"><summary className="cursor-pointer font-semibold">Set a professional designation</summary><div className="mt-2"><DesignationForm staff={staff} roles={roles} /></div></details>
        <details className="card"><summary className="cursor-pointer font-semibold">Give someone an acting responsibility</summary><div className="mt-2"><ActingForm staff={staff} roles={roles} /></div></details>
      </section>
    </>
  );
}
