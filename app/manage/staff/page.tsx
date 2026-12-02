import type { Metadata } from "next";
import Link from "next/link";
import { AddStaffForm, ResetPinForm } from "@/components/ManageForms";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext, getPinStatus } from "@/lib/auth";
import { clearPinLockoutAction, setStaffActiveAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, can } = await getManagerContext();
  const canManage = can("manage_staff");
  const canUnlock = can("unlock_pin");
  // Independent lookups run side by side, not one after the other
  const [pin, { data }] = await Promise.all([
    getPinStatus(),
    supabase.from("staff").select("id, display_name, active, employee_ref").order("active", { ascending: false }).order("display_name"),
  ]);
  const staff = data ?? [];
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Staff</h1>
      <p className="mb-4 text-slate-700">Staff don&apos;t need an account. They sign in with their Employee ID (if you imported one) or a 6-digit PIN. PINs are shown once when created and can&apos;t be looked up later, only reset.</p>
      <Flash ok={sp.ok} error={sp.error} />
      {pin.failed_24h > 0 && (
        <section aria-labelledby="pinsec" className={`card mb-4 ${pin.locked ? "border-red-600" : "border-amber-500"}`}>
          <h2 id="pinsec" className="font-semibold">{pin.locked ? "PIN entry is locked" : "Wrong PIN attempts"}</h2>
          <p className="text-slate-700">
            {pin.failed_24h} wrong PIN {pin.failed_24h === 1 ? "attempt" : "attempts"} in the last 24 hours ({pin.failed_15m} in the last 15 minutes).
            {pin.locked ? " Staff can't collect or return until the count drops or you unlock." : " If this wasn't staff mistyping, someone may be guessing PINs: reset the PINs of anyone you're worried about."}
          </p>
          {canUnlock && <form action={clearPinLockoutAction} className="mt-2">
            <SubmitButton className="btn btn-secondary min-h-10" pendingText="Unlocking…">{pin.locked ? "Unlock PIN entry" : "Clear the count"}</SubmitButton>
          </form>}
        </section>
      )}
      {canManage && <p className="mb-3"><Link className="btn btn-secondary" href="/manage/staff/import">Import many from a spreadsheet</Link></p>}
      {canManage && <AddStaffForm />}
      <h2 className="mb-3 mt-8 text-xl font-semibold">Everyone ({staff.length})</h2>
      {staff.length === 0 ? <p className="card text-slate-700">No staff yet. Add the first person above.</p> : (
        <ul className="grid gap-3">
          {staff.map((s) => (
            <li key={s.id} className="card flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-lg font-semibold">{s.display_name}{s.employee_ref && <span className="ml-2 font-mono text-sm font-normal text-slate-600">ID {s.employee_ref}</span>}</p>
                <p className={s.active ? "text-emerald-800" : "text-slate-600"}>{s.active ? "Active" : "Deactivated: PIN doesn't work"}</p>
              </div>
              {canManage && <div className="flex flex-wrap items-start gap-2">
                {s.active && <ResetPinForm staffId={s.id} displayName={s.display_name} />}
                <form action={setStaffActiveAction}>
                  <input type="hidden" name="staffId" value={s.id} /><input type="hidden" name="active" value={String(!s.active)} />
                  <SubmitButton className="btn btn-secondary min-h-10" pendingText="…">{s.active ? "Deactivate" : "Reactivate"}</SubmitButton>
                </form>
              </div>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
