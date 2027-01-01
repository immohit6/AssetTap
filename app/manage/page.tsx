import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { StatusBadge, STATUS_LABELS } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { Alert, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { formatDuration, formatInTimeZone } from "@/lib/time";
import { boardStatuses } from "@/lib/validators";
import { manageAssetAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live board" };

interface Row {
  id: string; name: string; category: string; short_code: string; status: string; display_status: string;
  holder_name: string | null; checked_out_at: string | null; checked_out_local: string | null; due_at: string | null; due_local: string | null;
}

const ATTENTION = [
  { status: "overdue", tone: "bg-red-700 border-red-700 text-white" },
  { status: "faulty", tone: "bg-amber-400 border-amber-400 text-amber-950" },
  { status: "missing", tone: "bg-red-700 border-red-700 text-white" },
] as const;

/** Initials for the holder's avatar (decorative; the full name is always shown beside it). */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

const STANDARD_FILTERS = [null, "available", "checked_out", "retired"] as const;

export default async function Board({ searchParams }: { searchParams: Promise<{ status?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility, can, orgId } = await getManagerContext();
  const [{ data, error }, { data: onboarding }, { count: heldCount, error: heldError }] = await Promise.all([
    supabase
      .from("asset_board")
      .select("id, name, category, short_code, status, display_status, holder_name, checked_out_at, checked_out_local, due_at, due_local")
      .eq("facility_id", facility.id)
      .order("name"),
    supabase.rpc("get_onboarding", { p_org: orgId, p_facility: facility.id }),
    supabase.from("asset_holds").select("id", { count: "exact", head: true }).eq("facility_id", facility.id).eq("status", "open"),
  ]);
  const ob = onboarding as { done: number; total: number; welcome_seen: boolean; completed: boolean } | null;
  if (ob && !ob.welcome_seen) redirect("/manage/welcome");
  const rows = (data ?? []) as Row[];
  const loaded = !error && data !== null;
  const checkedAt = loaded ? new Date().toISOString() : null;
  const filter = boardStatuses.find((s) => s === sp.status);
  const shown = filter ? rows.filter((r) => r.display_status === filter) : rows;
  const count = (s: string) => rows.filter((r) => r.display_status === s).length;

  return (
    <>
      <PageHeader title="Live board" intro={`See who has equipment at ${facility.name} and when it’s due back.`}
        actions={<>
          {loaded && rows.length > 0 && can("view") && <LinkButton href="/manage/labels?all=1">Print all QR labels</LinkButton>}
          {can("view") && <LinkButton href="/manage/handover" variant="primary">Shift handover</LinkButton>}
        </>} />
      <Flash ok={sp.ok} error={sp.error} />

      {((ob && !ob.completed) || heldError || (heldCount ?? 0) > 0) && (
        <section aria-label="Things that need you" className="mb-6 grid overflow-hidden rounded-2xl border border-[#dfe9ee] bg-white sm:grid-cols-2">
          {ob && !ob.completed && (
            <div className="flex flex-col gap-2.5 border-b border-[#eef3f5] p-4 sm:border-r sm:px-5">
              <p className="font-semibold text-brand-900">Setting up: {ob.done} of {ob.total} steps done.</p>
              <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-brand-50"><div className="h-full rounded-full bg-brand-600" style={{ width: `${ob.total ? Math.round((ob.done / ob.total) * 100) : 0}%` }} /></div>
              <Link href="/manage/welcome#checklist" className="inline-flex min-h-11 w-fit items-center font-semibold text-brand-700 underline">Continue setup</Link>
            </div>
          )}
          {heldError ? (
            <div className="border-b border-[#eef3f5] bg-amber-50 p-4 sm:px-5"><p className="font-semibold text-amber-900">The quarantine count couldn’t be checked.</p></div>
          ) : (heldCount ?? 0) > 0 && (
            <div role="status" className="flex flex-col gap-2.5 border-b border-[#eef3f5] bg-amber-50 p-4 sm:px-5">
              <p className="font-semibold text-amber-900">{heldCount} {heldCount === 1 ? "item is" : "items are"} in quarantine and cannot be collected.</p>
              <Link href="/manage/quarantine" className="inline-flex min-h-11 w-fit items-center font-semibold text-amber-900 underline">Open quarantine</Link>
            </div>
          )}
        </section>
      )}

      {!loaded ? (
        <div className="space-y-3">
          <Alert tone="danger" title="Equipment couldn’t be loaded">Refresh the board to try again.</Alert>
          <AutoRefresh />
        </div>
      ) : (
        <>
          <nav aria-label="Filter by status" className="mb-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">Needs attention</h2>
              <AutoRefresh snapshot={checkedAt ? { at: checkedAt, local: formatInTimeZone(checkedAt, facility.timezone) } : undefined} />
            </div>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {ATTENTION.map(({ status, tone }) => {
                const total = count(status);
                return (
                  <Link
                    key={status}
                    href={`/manage?status=${status}`}
                    aria-current={filter === status ? "page" : undefined}
                    className={`flex min-h-20 flex-col justify-between gap-1 rounded-2xl border p-3 sm:min-h-24 sm:px-5 sm:py-4 ${total > 0 ? tone : "border-[#dfe9ee] bg-white text-brand-900"} ${filter === status ? "ring-4 ring-brand-600/40" : "hover:shadow-md"}`}
                  >
                    <span className={`text-sm font-semibold ${filter === status ? "underline underline-offset-4" : ""}`}>{STATUS_LABELS[status]}</span>
                    <span className={`font-display text-3xl leading-none font-extrabold tabular-nums sm:text-4xl ${total > 0 ? "" : "text-slate-600"}`}>{total}</span>
                  </Link>
                );
              })}
            </div>
          </nav>

          <section aria-labelledby="equipment-heading" className="rounded-2xl border border-[#dfe9ee] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-[#eef3f5] px-4 py-4 sm:px-5">
              <div>
                <h2 id="equipment-heading" className="text-lg font-bold">
                  {filter ? `${STATUS_LABELS[filter]} equipment` : "Equipment"}
                </h2>
                <p className="mt-0.5 text-sm text-slate-700">{shown.length} {shown.length === 1 ? "item" : "items"} · Times shown for this facility.</p>
              </div>
              <ul aria-label="Show" className="flex flex-wrap gap-1 rounded-xl bg-[#f0f4f6] p-1">
                {STANDARD_FILTERS.map((status) => {
                  const active = (filter ?? null) === status;
                  return (
                    <li key={status ?? "all"}>
                      <Link
                        href={status ? `/manage?status=${status}` : "/manage"}
                        aria-current={active ? "page" : undefined}
                        className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors ${active ? "bg-white font-bold text-brand-900 shadow-sm" : "font-semibold text-slate-700 hover:bg-white/70"}`}
                      >
                        {status ? STATUS_LABELS[status] : "All equipment"}
                        <span className="tabular-nums text-slate-600">{status ? count(status) : rows.length}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="p-3 sm:p-4 xl:p-0">
            {rows.length === 0 ? (
              <Card title="Setting up this facility" className="border-0">
                <p className="mt-1 text-slate-700">Work down this list. Each step opens the right page.</p>
                <ol className="mt-3 list-decimal space-y-2 pl-5">
                  <li><Link className="underline" href="/manage/settings">Check the rules</Link> (how long equipment may be out, shift times).</li>
                  <li><Link className="underline" href="/manage/assets/import">Import your equipment from a spreadsheet</Link>, or <Link className="underline" href="/manage/assets">add items one by one</Link>.</li>
                  <li><strong>Print the QR labels</strong> for everything you added, then stick one on each item. The import screen and the equipment list both have a print button.</li>
                  <li><Link className="underline" href="/manage/staff">Add your staff</Link> and give each person a setup code.</li>
                  <li>Optional: <Link className="underline" href="/manage/kiosks">set up a shared ward tablet</Link>.</li>
                </ol>
                <LinkButton href="/manage/assets/import" variant="primary" className="mt-4">Start with the equipment</LinkButton>
              </Card>
            ) : shown.length === 0 ? (
              <EmptyState
                title={`No ${STATUS_LABELS[filter ?? ""]?.toLowerCase()} equipment right now`}
                action={<LinkButton href="/manage">Show all equipment</LinkButton>}
              />
            ) : (
              <EquipmentTable rows={shown} canManage={can("manage_assets")} returnTo={filter ? `/manage?status=${filter}` : "/manage"} />
            )}
            </div>
          </section>
        </>
      )}
    </>
  );
}

function EquipmentTable({ rows, canManage, returnTo }: { rows: Row[]; canManage: boolean; returnTo: string }) {
  return (
    <div className="xl:overflow-hidden xl:rounded-b-2xl">
      <table role="table" className="block w-full text-left xl:table">
        <caption className="sr-only">Equipment status</caption>
        <thead role="rowgroup" className="sr-only text-sm xl:not-sr-only xl:table-header-group">
          <tr role="row">
            <th role="columnheader" scope="col" className="w-[26%] px-5 py-3 font-semibold text-slate-700!">Item</th>
            <th role="columnheader" scope="col" className="px-3 py-3 font-semibold text-slate-700!">Status</th>
            <th role="columnheader" scope="col" className="px-3 py-3 font-semibold text-slate-700!">Held by</th>
            <th role="columnheader" scope="col" className="px-3 py-3 font-semibold text-slate-700!">Out since</th>
            <th role="columnheader" scope="col" className="px-3 py-3 font-semibold text-slate-700!">Due back</th>
            {canManage && <th role="columnheader" scope="col" className="px-5 py-3"><span className="sr-only">Actions</span></th>}
          </tr>
        </thead>
        <tbody role="rowgroup" className="grid gap-3 xl:table-row-group">
          {rows.map((r) => {
            const overdue = r.display_status === "overdue";
            return (
              <tr key={r.id} role="row" className={`grid grid-cols-2 items-start gap-3 rounded-xl border px-3.5 py-3 xl:table-row xl:rounded-none xl:border-x-0 xl:border-b-0 xl:border-t-[#eef3f5] xl:align-middle ${overdue ? "border-red-300 bg-red-50/40" : "border-[#dfe9ee] bg-white xl:hover:bg-slate-50"}`}>
                <th role="rowheader" scope="row" className="min-w-0 text-left wrap-anywhere xl:px-5 xl:py-3.5">
                  <span className="flex items-center gap-3">
                    <span aria-hidden="true" className="hidden size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-xs font-bold text-brand-700 sm:grid">{r.short_code.split("-")[0]?.slice(0, 3)}</span>
                    <span className="min-w-0">
                      <Link className="font-semibold text-brand-900 underline decoration-brand-600/30 underline-offset-4 hover:decoration-brand-700" href={`/manage/assets/${r.id}`}>{r.name}</Link>
                      <span className="mt-0.5 block text-sm font-normal text-slate-700">{r.short_code}{r.category ? ` · ${r.category}` : ""}</span>
                    </span>
                  </span>
                </th>
                <td role="cell" className="min-w-0 text-right break-words xl:px-3 xl:py-3.5 xl:text-left">
                  <StatusBadge status={r.display_status} />
                </td>
                <td role="cell" className="min-w-0 border-t border-slate-100 pt-2 text-sm wrap-anywhere xl:border-0 xl:px-3 xl:py-3.5">
                  <span aria-hidden="true" className="mb-0.5 block font-medium text-slate-700 xl:hidden">Held by</span>
                  {r.holder_name ? (
                    <span className="flex items-center gap-2">
                      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-[#dce8f5] text-[11px] font-bold text-[#193e68]">{initials(r.holder_name)}</span>
                      {r.holder_name}
                    </span>
                  ) : "–"}
                </td>
                <td role="cell" className="min-w-0 border-t border-slate-100 pt-2 text-sm wrap-anywhere xl:border-0 xl:px-3 xl:py-3.5">
                  <span aria-hidden="true" className="mb-0.5 block font-medium text-slate-700 xl:hidden">Out since</span>
                  {r.checked_out_at ? <>{r.checked_out_local}<span className="block text-slate-700">{formatDuration(r.checked_out_at)} ago</span></> : "–"}
                </td>
                <td role="cell" className="min-w-0 text-sm wrap-anywhere xl:px-3 xl:py-3.5">
                  <span aria-hidden="true" className="mb-0.5 block font-medium text-slate-700 xl:hidden">Due back</span>
                  {r.status === "checked_out" && r.due_local ? (
                    overdue ? (
                      <span className="font-bold text-red-800">{r.due_local}{r.due_at && <span className="block font-semibold">{formatDuration(r.due_at)} late</span>}</span>
                    ) : r.due_local
                  ) : "–"}
                </td>
                {canManage && (
                  <td role="cell" className="col-span-2 max-xl:empty:hidden xl:px-5 xl:py-3.5 xl:text-right">
                    {r.status === "checked_out" && (
                      <RowAction assetId={r.id} action="force_return" label="Mark returned" pendingText="Returning…" returnTo={returnTo} />
                    )}
                    {r.status === "faulty" && (
                      <RowAction assetId={r.id} action="resolve_fault" label="Fault resolved" pendingText="Saving…" returnTo={returnTo} />
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RowAction({ assetId, action, label, pendingText, returnTo }: {
  assetId: string; action: "force_return" | "resolve_fault"; label: string; pendingText: string; returnTo: string;
}) {
  return (
    <form action={manageAssetAction}>
      <input type="hidden" name="assetId" value={assetId} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <SubmitButton className="btn btn-secondary w-full text-sm! xl:w-auto" pendingText={pendingText}>
        {label}
      </SubmitButton>
    </form>
  );
}
