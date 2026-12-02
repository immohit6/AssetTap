import type { Metadata } from "next";
import { getManagerContext } from "@/lib/auth";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin log" };

const LABEL: Record<string, string> = {
  staff_created: "Added a staff member", staff_pin_reset: "Reset a PIN", staff_deactivated: "Deactivated a staff member",
  staff_reactivated: "Reactivated a staff member", kiosk_created: "Created a tablet", kiosk_link_reissued: "New tablet setup link",
  kiosk_revoked: "Switched off a tablet", pin_lockout_cleared: "Cleared sign-in attempt counts",
  setup_code_issued: "Created a PIN setup code", staff_unlocked: "Unblocked a staff member", staff_bulk_imported: "Imported staff",
  member_role_changed: "Changed a manager's role", facility_grant_changed: "Changed a manager's facility access",
};

export default async function AuditPage() {
  const { supabase, facility } = await getManagerContext();
  const { data } = await supabase.from("audit_log").select("id, action, detail, actor_email, created_at").order("created_at", { ascending: false }).limit(200);
  const rows = data ?? [];
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">Admin log</h1>
      <p className="mb-4 text-slate-700">Who changed staff, PINs and tablets, and when. This record can&apos;t be edited or deleted. PINs are never shown. Times are in {facility.timezone}.</p>
      {rows.length === 0 ? <p className="card text-slate-700">Nothing recorded yet.</p> : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[34rem] text-left">
            <caption className="sr-only">Administrative actions</caption>
            <thead className="bg-slate-100 text-sm text-slate-700"><tr><th scope="col" className="p-3">When</th><th scope="col" className="p-3">What</th><th scope="col" className="p-3">Detail</th><th scope="col" className="p-3">By</th></tr></thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap p-3">{formatInTimeZone(r.created_at, facility.timezone)}</td>
                  <th scope="row" className="p-3 font-semibold">{LABEL[r.action] ?? r.action}</th>
                  <td className="p-3">{r.detail ?? ""}</td>
                  <td className="p-3">{r.actor_email ?? "Manager"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
