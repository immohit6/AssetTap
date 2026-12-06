import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui";
import { AutoRefresh } from "@/components/AutoRefresh";
import { getManagerContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shift readiness" };

type Readiness = {
  generated_at: string; ready: boolean; issues: string[]; counts: Record<string, number>;
  dedicated: { asset_id: string; name: string; extension: string | null; state: string; for: string | null; holder: string | null }[];
  pools: { pool_id: string; name: string; total: number; available: number; roles: string[]; is_open: boolean }[];
  overdue: { asset_id: string; name: string; holder: string; minutes_overdue: number }[];
  left_with_equipment: { staff_name: string; at: string; holding: number }[];
  needs_reconciliation: number;
};
const LABEL: Record<string, string> = { available: "Available", held: "In use", reserved: "Reserved", faulty: "Faulty", out_of_service: "Out of service", missing: "Missing", inspection_blocked: "Inspection overdue", needs_reconciliation: "Needs a check" };

export default async function ReadinessPage() {
  const { supabase, can, facility } = await getManagerContext();
  if (!can("view")) redirect("/manage");
  const [{ data, error }, unmanagedRes] = await Promise.all([
    supabase.rpc("dock_readiness", { p_facility: facility.id }),
    supabase.rpc("dock_unmanaged_phones", { p_facility: facility.id }),
  ]);
  const unmanaged = (unmanagedRes.data ?? { required: false, phones: [] }) as unknown as { required: boolean; phones: { id: string; name: string }[] };
  if (error || !data) return <p role="alert" className="card border-red-300 text-red-800">Shift readiness couldn&apos;t be loaded. Please refresh.</p>;
  const r = data as unknown as Readiness;
  const tz = facility.timezone;
  return (
    <>
      <AutoRefresh />
      <h1 className="mb-1 text-2xl font-bold">Shift readiness</h1>
      <p className="mb-4 text-slate-700">Is the equipment the next shift needs actually here? Updated {formatInTimeZone(r.generated_at, tz)}.</p>

      <section aria-labelledby="status" className={`card mb-4 border-2 ${r.ready ? "border-emerald-500" : "border-amber-500"}`}>
        <h2 id="status" className="text-xl font-bold">{r.ready ? "Ready for the next shift" : `${r.issues.length} thing${r.issues.length === 1 ? "" : "s"} to look at`}</h2>
        {!r.ready && <ul className="mt-2 list-disc pl-5">{r.issues.map((i, n) => <li key={n}>{i}</li>)}</ul>}
        {r.ready && <p className="text-slate-700">Every dedicated phone is available, every pool has a phone free, and nothing is overdue.</p>}
      </section>

      {unmanaged.phones.length > 0 && (
        <section aria-labelledby="unmanaged" role="status" className="card mb-4 border-2 border-amber-500 bg-amber-50">
          <h2 id="unmanaged" className="font-semibold">{unmanaged.phones.length} phone{unmanaged.phones.length === 1 ? " has" : "s have"} not been set up</h2>
          <p>{unmanaged.phones.map((p) => p.name).join(", ")}</p>
          <p className="text-sm text-slate-700">{unmanaged.required ? "Staff cannot collect these until they are set up." : "Anyone can collect these at the moment."} Set them up under <Link className="underline" href="/manage/equipment">Equipment allocation</Link>.</p>
        </section>
      )}

      <section aria-labelledby="counts" className="mb-6">
        <h2 id="counts" className="mb-2 text-lg font-semibold">All phones</h2>
        <ul className="flex flex-wrap gap-2">
          {Object.entries(r.counts).map(([k, n]) => <li key={k} className="card py-2"><span className="text-2xl font-bold">{n}</span> <span className="text-slate-700">{LABEL[k] ?? k}</span></li>)}
          {Object.keys(r.counts).length === 0 && <li className="card text-slate-700">No phones set up yet.</li>}
        </ul>
      </section>

      <section aria-labelledby="ded" className="mb-6">
        <h2 id="ded" className="mb-2 text-lg font-semibold">Dedicated phones</h2>
        {r.dedicated.length === 0 ? <p className="card text-slate-700">No dedicated phones.</p> : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {r.dedicated.map((d) => (
              <li key={d.asset_id} className="card"><p className="font-semibold">{d.name}{d.extension ? ` (ext ${d.extension})` : ""}</p><p className="text-sm text-slate-700">For {d.for ?? "nobody yet"}</p><p className="mt-1"><Badge tone={d.state === "available" ? "success" : "warning"}>{LABEL[d.state] ?? d.state}</Badge>{d.holder ? ` with ${d.holder}` : ""}</p></li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="pools" className="mb-6">
        <h2 id="pools" className="mb-2 text-lg font-semibold">Shared pools</h2>
        {r.pools.length === 0 ? <p className="card text-slate-700">No shared pools.</p> : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {r.pools.map((p) => (
              <li key={p.pool_id} className="card"><p className="font-semibold">{p.name}</p><p className="text-sm text-slate-700">{p.is_open ? "Everyone" : p.roles.join(", ") || "No roles"}</p><p className="mt-1"><Badge tone={p.available > 0 ? "success" : "danger"}>{p.available} of {p.total} free</Badge></p></li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="over" className="mb-6">
        <h2 id="over" className="mb-2 text-lg font-semibold">Overdue</h2>
        {r.overdue.length === 0 ? <p className="card text-slate-700">Nothing is overdue.</p> : (
          <ul className="grid gap-2">{r.overdue.map((o) => <li key={o.asset_id} className="card"><strong>{o.name}</strong> with {o.holder}, overdue by {o.minutes_overdue} minutes</li>)}</ul>
        )}
      </section>

      <section aria-labelledby="left" className="mb-6">
        <h2 id="left" className="mb-2 text-lg font-semibold">Left with equipment</h2>
        {r.left_with_equipment.length === 0 ? <p className="card text-slate-700">Nobody has left with equipment in the last 12 hours.</p> : (
          <ul className="grid gap-2">{r.left_with_equipment.map((l, i) => <li key={i} className="card">{l.staff_name} did the leaving check at {formatInTimeZone(l.at, tz)} with {l.holding} item(s) still out.</li>)}</ul>
        )}
      </section>
    </>
  );
}
