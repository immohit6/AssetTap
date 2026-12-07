import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { StatusBadge, STATUS_LABELS } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext } from "@/lib/auth";
import { formatDuration } from "@/lib/time";
import { boardStatuses } from "@/lib/validators";
import { manageAssetAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live board" };

interface Row {
  id: string; name: string; category: string; short_code: string; status: string; display_status: string;
  holder_name: string | null; checked_out_at: string | null; checked_out_local: string | null; due_local: string | null;
}

export default async function Board({ searchParams }: { searchParams: Promise<{ status?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can, orgId } = await getManagerContext();
  const [{ data }, { data: onboarding }, { count: heldCount }] = await Promise.all([
    supabase
      .from("asset_board")
      .select("id, name, category, short_code, status, display_status, holder_name, checked_out_at, checked_out_local, due_local")
      .eq("facility_id", facility.id)
      .order("name"),
    supabase.rpc("get_onboarding", { p_org: orgId, p_facility: facility.id }),
    supabase.from("asset_holds").select("id", { count: "exact", head: true }).eq("facility_id", facility.id).eq("status", "open"),
  ]);
  const ob = onboarding as { done: number; total: number; welcome_seen: boolean; completed: boolean } | null;
  if (ob && !ob.welcome_seen) redirect("/manage/welcome"); // first visit after payment: the welcome page
  const rows = (data ?? []) as Row[];
  const filter = boardStatuses.find((s) => s === sp.status);
  const shown = filter ? rows.filter((r) => r.display_status === filter) : rows;
  const count = (s: string) => rows.filter((r) => r.display_status === s).length;

  return (
    <>
      <AutoRefresh />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Live board</h1>
          <p className="text-slate-600">Overdue means past the item&apos;s due time (set when it was collected; change the rules under Settings). Times are in {facility.timezone}.</p>
        </div>
        {rows.length > 0 && can("view") && <Link href="/manage/labels?all=1" className="btn btn-secondary min-h-10">Print QR labels for all equipment</Link>}
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {ob && !ob.completed && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50 p-3">
          <p className="font-medium text-brand-900">Setting up: {ob.done} of {ob.total} steps done.</p>
          <Link href="/manage/welcome#checklist" className="btn btn-secondary min-h-10">Continue setup</Link>
        </div>
      )}

      {(heldCount ?? 0) > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="font-medium">{heldCount} {heldCount === 1 ? "item is" : "items are"} in quarantine and cannot be collected.</p>
          <Link href="/manage/quarantine" className="btn btn-secondary min-h-10">Open quarantine</Link>
        </div>
      )}

      <nav aria-label="Filter by status" className="mb-4 flex flex-wrap gap-2">
        <Link href="/manage" aria-current={!filter ? "page" : undefined} className={`btn min-h-10 ${!filter ? "btn-primary" : "btn-secondary"}`}>All ({rows.length})</Link>
        {boardStatuses.map((s) => (
          <Link key={s} href={`/manage?status=${s}`} aria-current={filter === s ? "page" : undefined} className={`btn min-h-10 ${filter === s ? "btn-primary" : "btn-secondary"}`}>
            {STATUS_LABELS[s]} ({count(s)})
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <div className="card">
          <h2 className="text-lg font-semibold">Setting up this facility</h2>
          <p className="mt-1 text-slate-700">Work down this list. Each step opens the right page.</p>
          <ol className="mt-3 list-decimal space-y-2 pl-5">
            <li><Link className="underline" href="/manage/settings">Check the rules</Link> (how long equipment may be out, shift times).</li>
            <li><Link className="underline" href="/manage/assets/import">Import your equipment from a spreadsheet</Link>, or <Link className="underline" href="/manage/assets">add items one by one</Link>.</li>
            <li><strong>Print the QR labels</strong> for everything you added, then stick one on each item. The import screen and the equipment list both have a print button.</li>
            <li><Link className="underline" href="/manage/staff">Add your staff</Link> and give each person a setup code.</li>
            <li>Optional: <Link className="underline" href="/manage/kiosks">set up a shared ward tablet</Link>.</li>
          </ol>
          <Link href="/manage/assets/import" className="btn btn-primary mt-4">Start with the equipment</Link>
        </div>
      ) : shown.length === 0 ? (
        <p className="card text-slate-700">Nothing is {STATUS_LABELS[filter ?? ""]?.toLowerCase()} right now.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[40rem] text-left">
            <caption className="sr-only">Equipment status</caption>
            <thead className="bg-slate-100 text-sm text-slate-700">
              <tr><th scope="col" className="p-3">Item</th><th scope="col" className="p-3">Status</th><th scope="col" className="p-3">Held by</th><th scope="col" className="p-3">Out since</th><th scope="col" className="p-3">Due back</th><th scope="col" className="p-3"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {shown.map((r) => (
                <tr key={r.id}>
                  <th scope="row" className="p-3 font-semibold"><Link className="underline" href={`/manage/assets/${r.id}`}>{r.name}</Link><span className="block text-sm font-normal text-slate-600">{r.short_code}{r.category ? ` · ${r.category}` : ""}</span></th>
                  <td className="p-3"><StatusBadge status={r.display_status} /></td>
                  <td className="p-3">{r.holder_name ?? "–"}</td>
                  <td className="p-3">{r.checked_out_at ? <>{r.checked_out_local}<span className="block text-sm text-slate-600">{formatDuration(r.checked_out_at)} ago</span></> : "–"}</td>
                  <td className="p-3">{r.status === "checked_out" && r.due_local ? r.due_local : "–"}</td>
                  <td className="p-3">
                    {can("manage_assets") && r.status === "checked_out" && (
                      <form action={manageAssetAction}>
                        <input type="hidden" name="assetId" value={r.id} /><input type="hidden" name="action" value="force_return" /><input type="hidden" name="returnTo" value="/manage" />
                        <SubmitButton className="btn btn-secondary min-h-10" pendingText="…">Mark returned</SubmitButton>
                      </form>
                    )}
                    {can("manage_assets") && r.status === "faulty" && (
                      <form action={manageAssetAction}>
                        <input type="hidden" name="assetId" value={r.id} /><input type="hidden" name="action" value="resolve_fault" /><input type="hidden" name="returnTo" value="/manage" />
                        <SubmitButton className="btn btn-secondary min-h-10" pendingText="…">Fault resolved</SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
