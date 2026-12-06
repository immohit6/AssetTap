import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Badge } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { AUDIT_LABEL } from "@/lib/audit";
import { GUEST_CATEGORY_LABEL, GUEST_STATUS_LABEL, type GuestCategory, type GuestStatus } from "@/lib/guests";
import { formatInTimeZone } from "@/lib/time";
import { uuidSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Guest history" };

type History = {
  staff: { id: string; name: string; category: GuestCategory; agency_name: string | null; converted_at: string | null; status: GuestStatus };
  periods: { id: string; starts_at: string; expires_at: string; preset: string; reason: string | null; authorised_by_email: string | null; extended_count: number; revoked_at: string | null; revoke_reason: string | null; allowed_categories: string[]; allowed_item_count: number }[];
  activity: { at: string; type: string; asset_name: string; short_code: string; by_manager: boolean }[];
  audit: { at: string; action: string; by: string | null; detail: string | null }[];
};
const EVENT: Record<string, string> = { collected: "Collected", returned: "Returned", transfer_offered: "Offered to someone", transfer_accepted: "Hand-over accepted", transfer_received: "Received", fault_reported: "Reported a fault" };

export default async function GuestHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const id = uuidSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const { supabase, can, facility } = await getManagerContext();
  if (!can("manage_guests")) redirect("/manage");
  const { data, error } = await supabase.rpc("guest_history", { p_staff: id.data });
  if (error || !data) notFound();
  const h = data as History;
  const tz = facility.timezone;
  return (
    <>
      <p className="mb-2"><Link className="underline" href="/manage/guests">← Guest staff</Link></p>
      <h1 className="mb-1 text-2xl font-bold">{h.staff.name}</h1>
      <p className="mb-4 flex flex-wrap items-center gap-2 text-slate-700">
        <Badge tone="info">{GUEST_STATUS_LABEL[h.staff.status]}</Badge>{GUEST_CATEGORY_LABEL[h.staff.category]}{h.staff.agency_name ? `, ${h.staff.agency_name}` : ""}
        {h.staff.converted_at && ` (made permanent ${formatInTimeZone(h.staff.converted_at, tz)})`}
      </p>
      <section aria-labelledby="periods" className="mb-6">
        <h2 id="periods" className="mb-2 text-xl font-semibold">Access periods ({h.periods.length})</h2>
        <ul className="grid gap-2">
          {h.periods.map((p) => (
            <li key={p.id} className="card">
              <p>{formatInTimeZone(p.starts_at, tz)} to <strong>{formatInTimeZone(p.expires_at, tz)}</strong>{p.extended_count ? ` (extended ${p.extended_count}×)` : ""}</p>
              <p className="text-sm text-slate-700">
                Equipment: {[...p.allowed_categories.map((c) => `all ${c}`), ...(p.allowed_item_count ? [`${p.allowed_item_count} chosen item${p.allowed_item_count === 1 ? "" : "s"}`] : [])].join(", ") || "none"}
                {p.authorised_by_email ? `. Authorised by ${p.authorised_by_email}` : ""}{p.reason ? `. ${p.reason}` : ""}
                {p.revoked_at ? `. Revoked ${formatInTimeZone(p.revoked_at, tz)}${p.revoke_reason ? `: ${p.revoke_reason}` : ""}` : ""}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="activity" className="mb-6">
        <h2 id="activity" className="mb-2 text-xl font-semibold">Equipment activity</h2>
        {h.activity.length === 0 ? <p className="card text-slate-700">No equipment activity yet.</p> : (
          <ul className="grid gap-1">{h.activity.map((a, i) => <li key={i} className="card py-2">{formatInTimeZone(a.at, tz)}: {EVENT[a.type] ?? a.type.replace(/_/g, " ")} {a.asset_name}{a.by_manager ? " (by a manager)" : ""}</li>)}</ul>
        )}
      </section>
      <section aria-labelledby="audit">
        <h2 id="audit" className="mb-2 text-xl font-semibold">Manager actions</h2>
        {h.audit.length === 0 ? <p className="card text-slate-700">Nothing recorded.</p> : (
          <ul className="grid gap-1">{h.audit.map((a, i) => <li key={i} className="card py-2">{formatInTimeZone(a.at, tz)}: {AUDIT_LABEL[a.action] ?? a.action}{a.by ? ` by ${a.by}` : ""}{a.detail ? `. ${a.detail}` : ""}</li>)}</ul>
        )}
      </section>
    </>
  );
}
