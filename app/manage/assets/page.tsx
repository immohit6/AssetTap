import type { Metadata } from "next";
import Link from "next/link";
import { AddAssetForm } from "@/components/ManageForms";
import { SelectAll } from "@/components/SelectAll";
import { Flash } from "@/components/Flash";
import { StatusBadge, STATUS_LABELS } from "@/components/StatusBadge";
import { Alert, PageHeader } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { ASSET_PAGE_SIZE, parseAssetListParams, queryAssetPage } from "@/lib/asset-list";
import { boardStatuses } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Assets" };

export default async function AssetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const flash = { ok: typeof sp.ok === "string" ? sp.ok : undefined, error: typeof sp.error === "string" ? sp.error : undefined };
  const params = parseAssetListParams(sp);
  const { supabase, facility, can } = await getManagerContext();
  const { rows, total, error } = await queryAssetPage(supabase, facility.id, params);
  const pages = Math.max(1, Math.ceil(total / ASSET_PAGE_SIZE));
  const filtered = Boolean(params.q || params.status || params.category);
  const link = (page: number) => {
    const u = new URLSearchParams();
    if (params.q) u.set("q", params.q);
    if (params.status) u.set("status", params.status);
    if (params.category) u.set("category", params.category);
    if (page > 1) u.set("page", String(page));
    const qs = u.toString();
    return `/manage/assets${qs ? `?${qs}` : ""}`;
  };
  return (
    <>
      <PageHeader title="Assets" intro="Find equipment, update its details or print QR labels." />
      <Flash ok={flash.ok} error={flash.error} />
      {can("manage_assets") && (
        <details className="card">
          <summary className="min-h-11 cursor-pointer content-center font-semibold text-brand-900">Add or import equipment</summary>
          <div className="mt-3 space-y-3">
            <AddAssetForm />
            <Link className="btn btn-secondary" href="/manage/assets/import">Import from a spreadsheet</Link>
          </div>
        </details>
      )}

      <form method="get" className="card mt-6 grid gap-3 sm:grid-cols-2 sm:items-end xl:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto]" role="search" aria-label="Search equipment">
        <div className="min-w-0"><label htmlFor="q" className="label">Search by name, code or category</label><input id="q" name="q" defaultValue={params.q} maxLength={60} className="field" /></div>
        <div><label htmlFor="status" className="label">Status</label>
          <select id="status" name="status" defaultValue={params.status ?? ""} className="field"><option value="">Any</option>{boardStatuses.map((st) => <option key={st} value={st}>{STATUS_LABELS[st]}</option>)}</select></div>
        <input type="hidden" name="category" value={params.category} />
        <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-1">
          <button className="btn btn-primary">Search</button>
          {filtered && <Link className="btn btn-secondary" href="/manage/assets">Clear</Link>}
        </div>
      </form>

      <form method="get" action="/manage/labels" className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold">{filtered ? "Matching equipment" : "Your equipment"} {!error && ` (${total})`}</h2>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={rows.length === 0}>Print labels for ticked items</button>
            <Link className="btn btn-secondary" href="/manage/labels?all=1">Print all active</Link>
          </div>
        </div>
        {error ? (
          <Alert tone="danger">Equipment couldn’t be loaded. Refresh the page to try again.</Alert>
        ) : rows.length === 0 ? (
          <p className="card text-slate-700">{filtered ? "Nothing matches that search." : "No equipment yet."}</p>
        ) : (
          <>
            <label className="mb-3 inline-flex min-h-11 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold">
              <SelectAll name="id" label="Tick all items on this page" />
              Tick all items on this page
            </label>
            <div className="xl:rounded-xl xl:border xl:border-slate-200 xl:bg-white">
              <table role="table" className="block w-full text-left xl:table">
                <caption className="sr-only">All equipment</caption>
                <thead role="rowgroup" className="sr-only bg-slate-100 text-sm text-slate-700 xl:not-sr-only xl:table-header-group">
                  <tr role="row">
                    <th role="columnheader" scope="col" className="p-3">Print label</th>
                    <th role="columnheader" scope="col" className="p-3">Name</th>
                    <th role="columnheader" scope="col" className="p-3">Category</th>
                    <th role="columnheader" scope="col" className="p-3">Code</th>
                    <th role="columnheader" scope="col" className="p-3">Status</th>
                    <th role="columnheader" scope="col" className="p-3"><span className="sr-only">Edit</span></th>
                  </tr>
                </thead>
                <tbody role="rowgroup" className="grid gap-3 xl:table-row-group xl:divide-y xl:divide-slate-200">
                  {rows.map((r) => (
                    <tr key={r.id} role="row" className="grid grid-cols-2 items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 xl:table-row xl:border-0 xl:align-middle">
                      <td role="cell" className="order-4 xl:p-3">
                        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
                          <input type="checkbox" name="id" value={r.id} aria-label={`Print label for ${r.name}`} className="size-5 shrink-0" disabled={r.status === "retired"} />
                          <span className="xl:sr-only">Print label</span>
                        </label>
                      </td>
                      <th role="rowheader" scope="row" className="col-span-2 min-w-0 text-left font-semibold wrap-anywhere text-brand-900 xl:p-3">{r.name}</th>
                      <td role="cell" className="min-w-0 text-sm wrap-anywhere xl:p-3">
                        <span aria-hidden="true" className="block text-xs font-semibold text-slate-600 xl:hidden">Category</span>{r.category || "–"}
                      </td>
                      <td role="cell" className="min-w-0 text-sm wrap-anywhere xl:p-3">
                        <span aria-hidden="true" className="block text-xs font-semibold text-slate-600 xl:hidden">Code</span><span className="font-mono">{r.short_code}</span>
                      </td>
                      <td role="cell" className="col-span-2 xl:p-3"><StatusBadge status={r.display_status} /></td>
                      <td role="cell" className="order-5 text-right xl:p-3"><Link className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline underline-offset-4" href={`/manage/assets/${r.id}`}>Edit<span className="sr-only"> {r.name}</span></Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {pages > 1 && (
          <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-slate-700">Page {params.page} of {pages}</span>
            <span className="flex gap-2">
              {params.page > 1 && <Link className="btn btn-secondary min-h-10" href={link(params.page - 1)}>Previous</Link>}
              {params.page < pages && <Link className="btn btn-secondary min-h-10" href={link(params.page + 1)}>Next</Link>}
            </span>
          </nav>
        )}
      </form>
    </>
  );
}
