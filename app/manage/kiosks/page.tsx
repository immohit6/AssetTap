import type { Metadata } from "next";
import Link from "next/link";
import { AddKioskForm, ReissueKioskForm } from "@/components/ManageForms";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";
import { revokeKioskAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shared tablets" };

export default async function Kiosks({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can } = await getManagerContext();
  const canManage = can("manage_kiosks");
  const { data } = await supabase.from("kiosks").select("id, name, enrolled_at, revoked_at, enrol_expires_at, created_at, dock_id").eq("facility_id", facility.id).order("created_at", { ascending: false });
  const kiosks = data ?? [];
  const { data: dockRows } = await supabase.from("docks").select("id, name").eq("facility_id", facility.id);
  const dockName = new Map((dockRows ?? []).map((d) => [d.id, d.name]));
  const status = (k: (typeof kiosks)[number]) =>
    k.revoked_at ? "Switched off" : k.enrolled_at ? `In use (set up ${formatInTimeZone(k.enrolled_at, facility.timezone)})`
      : k.enrol_expires_at && new Date(k.enrol_expires_at) > new Date() ? "Waiting to be set up" : "Link expired";

  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Shared tablets</h1>
      <p className="mb-4 max-w-2xl text-slate-700">A shared tablet lets staff collect and return from one screen. Create a tablet, then scan its QR code with the tablet&apos;s camera (or open the one-time link in its browser). The code works once and registers the tablet to this facility. If it expires or goes unused, make a new one. You can switch a tablet off at any time, for example if it goes missing.</p>
      <Flash ok={sp.ok} error={sp.error} />
      {canManage && <AddKioskForm />}
      <h2 className="mb-3 mt-8 text-xl font-semibold">Your tablets ({kiosks.length})</h2>
      {kiosks.length === 0 ? <p className="card text-slate-700">No tablets yet.</p> : (
        <ul className="grid gap-3">
          {kiosks.map((k) => (
            <li key={k.id} className="card flex flex-wrap items-start justify-between gap-3">
              <div><p className="text-lg font-semibold">{k.name}</p><p className="text-slate-700">{status(k)}</p>{k.dock_id && <p className="text-sm text-slate-700">Station: {dockName.get(k.dock_id) ?? "a dock"}. <Link className="underline" href="/manage/equipment/hardware">Change</Link></p>}</div>
              {canManage && !k.revoked_at && (
                <div className="flex flex-wrap items-start gap-2">
                  <ReissueKioskForm kioskId={k.id} />
                  <form action={revokeKioskAction}><input type="hidden" name="kioskId" value={k.id} /><SubmitButton className="btn btn-danger min-h-10" pendingText="…">Switch off</SubmitButton></form>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
