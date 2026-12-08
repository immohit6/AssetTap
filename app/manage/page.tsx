import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { StatusBadge, STATUS_LABELS } from "@/components/StatusBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { getManagerContext } from "@/lib/auth";
import { formatDuration } from "@/lib/time";
import { boardStatuses, type BoardStatus } from "@/lib/validators";
import { manageAssetAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live board" };

interface Row {
  id: string; name: string; category: string; short_code: string; status: string; display_status: string;
  holder_name: string | null; checked_out_at: string | null; checked_out_local: string | null;
}

const filters: { status: BoardStatus | null; dot: string; tone: string }[] = [
  { status: "overdue", dot: "bg-red-600", tone: "bg-red-50 text-red-950 hover:bg-red-100/70" },
  { status: "faulty", dot: "bg-amber-600", tone: "bg-amber-50 text-amber-950 hover:bg-amber-100/70" },
  { status: "available", dot: "bg-emerald-700", tone: "bg-white text-brand-900 hover:bg-emerald-50" },
  { status: "checked_out", dot: "bg-sky-700", tone: "bg-white text-brand-900 hover:bg-sky-50" },
  { status: "retired", dot: "bg-slate-500", tone: "bg-white text-brand-900 hover:bg-slate-50" },
  { status: null, dot: "bg-brand-700", tone: "bg-white text-brand-900 hover:bg-brand-50" },
];

export default async function Board({ searchParams }: { searchParams: Promise<{ status?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility } = await getManagerContext();
  const { data, error } = await supabase
    .from("asset_board")
    .select("id, name, category, short_code, status, display_status, holder_name, checked_out_at, checked_out_local")
    .order("name");
  const rows = (data ?? []) as Row[];
  const filter = boardStatuses.find((s) => s === sp.status);
  const shown = filter ? rows.filter((r) => r.display_status === filter) : rows;

  return (
    <>
      <AutoRefresh />
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-5 gap-y-4 border-b border-stone-200 pb-5">
        <div>
          <h1 className="text-4xl font-bold tracking-tight text-brand-900 sm:text-5xl">Live board</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">
            Items are overdue after {facility.overdue_hours} h. Times are shown in {facility.timezone.replaceAll("_", " ")}.
          </p>
        </div>
        <Link href="/manage/assets" className="btn btn-primary rounded-xl!">
          Manage equipment
          <span aria-hidden className="relative size-4 shrink-0 before:absolute before:top-1/2 before:left-0.5 before:w-3 before:-translate-y-1/2 before:border-t-2 after:absolute after:top-1/2 after:right-0.5 after:size-2 after:-translate-y-1/2 after:rotate-45 after:border-t-2 after:border-r-2" />
        </Link>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      {error ? (
        <p role="alert" className="card border-red-200 text-red-900">Couldn&apos;t load equipment. Refresh the page to try again.</p>
      ) : (
        <>
          <nav aria-label="Filter equipment by status" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
            {filters.map(({ status, dot, tone }) => {
              const active = status === (filter ?? null);
              const count = status ? rows.filter((row) => row.display_status === status).length : rows.length;
              return (
                <Link
                  key={status ?? "all"}
                  href={status ? `/manage?status=${status}` : "/manage"}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-19 flex-col justify-between gap-1 rounded-2xl border px-3.5 py-2.5 transition-colors sm:min-h-23 sm:px-4 sm:py-3 ${tone} ${
                    active ? "border-brand-600 ring-1 ring-brand-600" : "border-stone-200"
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
                    {status ? STATUS_LABELS[status] : "All equipment"}
                  </span>
                  <span className="text-[1.65rem] leading-none font-bold tracking-tight tabular-nums sm:text-3xl">{count}</span>
                </Link>
              );
            })}
          </nav>

          <section aria-labelledby="equipment-heading" className="mt-7">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="equipment-heading" className="text-xl font-bold tracking-tight text-brand-900">
                {filter ? `${STATUS_LABELS[filter]} equipment` : "Equipment"}
              </h2>
              <span className="inline-flex items-center gap-2 text-sm font-medium text-slate-600">
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brand-600" />
                Refreshes every 30 seconds
              </span>
            </div>
            {rows.length === 0 ? (
              <div className="rounded-2xl border border-stone-200 bg-white px-5 py-10 text-center">
                <p className="text-lg font-bold text-brand-900">No equipment yet</p>
                <p className="mx-auto mt-1 max-w-sm text-slate-600">Add your first phone, radio or key, then print its QR label.</p>
                <Link href="/manage/assets" className="btn btn-primary mt-4 rounded-xl!">Add equipment</Link>
              </div>
            ) : shown.length === 0 ? (
              <div className="rounded-2xl border border-stone-200 bg-white px-5 py-8 text-center">
                <p className="font-medium text-slate-700">No {STATUS_LABELS[filter ?? ""]?.toLowerCase()} equipment right now.</p>
                <Link href="/manage" className="mt-3 inline-flex rounded-sm font-semibold text-brand-700 underline underline-offset-4">Show all equipment</Link>
              </div>
            ) : (
              <EquipmentTable rows={shown} />
            )}
          </section>
        </>
      )}
    </>
  );
}

function EquipmentTable({ rows }: { rows: Row[] }) {
  return (
    <div className="lg:rounded-2xl lg:border lg:border-stone-200 lg:bg-white">
      <table role="table" className="block w-full text-left lg:table">
        <caption className="sr-only">Equipment status</caption>
        <thead role="rowgroup" className="sr-only text-sm text-slate-600 lg:not-sr-only lg:table-header-group">
          <tr role="row" className="lg:bg-[#fcfcf8]">
            <th role="columnheader" scope="col" className="rounded-tl-2xl px-4 py-3 font-semibold">Item</th>
            <th role="columnheader" scope="col" className="px-4 py-3 font-semibold">Status</th>
            <th role="columnheader" scope="col" className="px-4 py-3 font-semibold">Held by</th>
            <th role="columnheader" scope="col" className="px-4 py-3 font-semibold">Out since</th>
            <th role="columnheader" scope="col" className="rounded-tr-2xl px-4 py-3"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="grid gap-2.5 lg:table-row-group">
          {rows.map((row) => (
            <tr
              key={row.id}
              role="row"
              className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start gap-3 rounded-2xl border border-stone-200 bg-white p-3.5 lg:table-row lg:border-x-0 lg:border-b-0 lg:bg-transparent lg:align-middle lg:transition-colors lg:hover:bg-[#fcfcf8]"
            >
              <th role="rowheader" scope="row" className="min-w-0 text-left wrap-anywhere lg:px-4 lg:py-3.5">
                <Link className="font-semibold text-brand-900 underline decoration-brand-700/30 underline-offset-4 hover:decoration-brand-700" href={`/manage/assets/${row.id}`}>{row.name}</Link>
                <span className="mt-0.5 block text-sm font-normal text-slate-600">{row.short_code}{row.category ? ` · ${row.category}` : ""}</span>
              </th>
              <td role="cell" className="text-right lg:px-4 lg:py-3.5 lg:text-left"><StatusBadge status={row.display_status} /></td>
              <td role="cell" className="min-w-0 border-t border-stone-100 pt-2.5 text-sm wrap-anywhere lg:border-0 lg:px-4 lg:py-3.5">
                <span aria-hidden className="mb-0.5 block font-medium text-slate-600 lg:hidden">Held by</span>
                {row.holder_name ?? "–"}
              </td>
              <td role="cell" className="col-start-2 min-w-0 border-t border-stone-100 pt-2.5 text-sm lg:border-0 lg:px-4 lg:py-3.5">
                <span aria-hidden className="mb-0.5 block font-medium text-slate-600 lg:hidden">Out since</span>
                {row.checked_out_at ? <>{row.checked_out_local}<span className="block text-slate-600">{formatDuration(row.checked_out_at)} ago</span></> : "–"}
              </td>
              <td role="cell" className="col-span-2 max-lg:empty:hidden lg:px-4 lg:py-3.5 lg:text-right">
                {row.status === "checked_out" && (
                  <RowAction assetId={row.id} action="force_return" label="Mark returned" pendingText="Returning…" />
                )}
                {row.status === "faulty" && (
                  <RowAction assetId={row.id} action="resolve_fault" label="Fault resolved" pendingText="Saving…" />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RowAction({ assetId, action, label, pendingText }: {
  assetId: string; action: "force_return" | "resolve_fault"; label: string; pendingText: string;
}) {
  return (
    <form action={manageAssetAction}>
      <input type="hidden" name="assetId" value={assetId} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="returnTo" value="/manage" />
      <SubmitButton
        className="min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-sm font-semibold text-brand-900 transition-colors hover:border-brand-600 hover:bg-brand-50 disabled:opacity-50 lg:w-auto"
        pendingText={pendingText}
      >
        {label}
      </SubmitButton>
    </form>
  );
}
