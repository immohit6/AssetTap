import type { Metadata } from "next";
import { AddStaffForm, ResetPinForm } from "@/components/ManageForms";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext } from "@/lib/auth";
import { setStaffActiveAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase } = await getManagerContext();
  const { data } = await supabase.from("staff").select("id, display_name, active").order("active", { ascending: false }).order("display_name");
  const staff = data ?? [];
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Staff</h1>
      <p className="mb-4 text-slate-700">Staff don&apos;t need an account. Each person gets a 6-digit PIN. PINs are shown once when created and can&apos;t be looked up later, only reset.</p>
      <Flash ok={sp.ok} error={sp.error} />
      <AddStaffForm />
      <h2 className="mb-3 mt-8 text-xl font-semibold">Everyone ({staff.length})</h2>
      {staff.length === 0 ? <p className="card text-slate-700">No staff yet. Add the first person above.</p> : (
        <ul className="grid gap-3">
          {staff.map((s) => (
            <li key={s.id} className="card flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-lg font-semibold">{s.display_name}</p>
                <p className={s.active ? "text-emerald-800" : "text-slate-600"}>{s.active ? "Active" : "Deactivated: PIN doesn't work"}</p>
              </div>
              <div className="flex flex-wrap items-start gap-2">
                {s.active && <ResetPinForm staffId={s.id} displayName={s.display_name} />}
                <form action={setStaffActiveAction}>
                  <input type="hidden" name="staffId" value={s.id} /><input type="hidden" name="active" value={String(!s.active)} />
                  <SubmitButton className="btn btn-secondary min-h-10" pendingText="…">{s.active ? "Deactivate" : "Reactivate"}</SubmitButton>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
