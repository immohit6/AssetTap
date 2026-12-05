import type { Metadata } from "next";
import Link from "next/link";
import { AddAssetForm } from "@/components/ManageForms";
import { SelectAll } from "@/components/SelectAll";
import { Flash } from "@/components/Flash";
import { StatusBadge } from "@/components/StatusBadge";
import { getManagerContext } from "@/lib/auth";
import { ASSET_PAGE_SIZE, parseAssetListParams, queryAssetPage } from "@/lib/asset-list";
import { boardStatuses } from "@/lib/validators";
import { STATUS_LABELS } from "@/components/StatusBadge";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Assets" };

export default async function AssetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const flash = { ok: typeof sp.ok === "string" ? sp.ok : undefined, error: typeof sp.error === "string" ? sp.error : undefined };
  const params = parseAssetListParams(sp);
  const { supabase, facility, can } = await getManagerContext();
  const { rows, total } = await queryAssetPage(supabase, facility.id, params);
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
      <h1 className="mb-4 text-2xl font-bold">Assets</h1>
      <Flash ok={flash.ok} error={flash.error} />
      {can("manage_assets") && <AddAssetForm />}
      {can("manage_assets") && <p className="mt-3"><Link className="btn btn-secondary" href="/manage/assets/import">Import many from a spreadsheet</Link></p>}

      <form method="get" className="card mt-6 flex flex-wrap items-end gap-3" role="search" aria-label="Search equipment">
        <div className="min-w-[12rem] flex-1"><label htmlFor="q" className="label">Search by name, code or category</label><input id="q" name="q" defaultValue={params.q} maxLength={60} className="field" /></div>
        <div><label htmlFor="status" className="label">Status</label>
          <select id="status" name="status" defaultValue={params.status ?? ""} className="field"><option value="">Any</option>{boardStatuses.map((st) => <option key={st} value={st}>{STATUS_LABELS[st]}</option>)}</select></div>
        <input type="hidden" name="category" value={params.category} />
        <button className="btn btn-primary">Search</button>
        {filtered && <Link className="btn btn-secondary" href="/manage/assets">Clear</Link>}
      </form>

      <form method="get" action="/manage/labels" className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold">{filtered ? "Matching equipment" : "Your equipment"} ({total})</h2>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={rows.length === 0}>Print labels for ticked items</button>
            <Link className="btn btn-secondary" href="/manage/labels?all=1">Print all active</Link>
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="card text-slate-700">{filtered ? "Nothing matches that search." : "Nothing here yet. Add your first item above."}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[34rem] text-left">
              <caption className="sr-only">All equipment</caption>
              <thead className="bg-slate-100 text-sm text-slate-700">
                <tr><th scope="col" className="p-3"><SelectAll name="id" label="Tick all items on this page" /></th><th scope="col" className="p-3">Name</th><th scope="col" className="p-3">Category</th><th scope="col" className="p-3">Code</th><th scope="col" className="p-3">Status</th><th scope="col" className="p-3"><span className="sr-only">Edit</span></th></tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((r) => (
                  <tr key={r.id} className={r.status === "retired" ? "text-slate-500" : ""}>
                    <td className="p-3"><input type="checkbox" name="id" value={r.id} aria-label={`Print label for ${r.name}`} className="h-5 w-5" disabled={r.status === "retired"} /></td>
                    <th scope="row" className="p-3 font-semibold">{r.name}</th>
                    <td className="p-3">{r.category || "–"}</td>
                    <td className="p-3 font-mono">{r.short_code}</td>
                    <td className="p-3"><StatusBadge status={r.display_status} /></td>
                    <td className="p-3"><Link className="underline" href={`/manage/assets/${r.id}`}>Edit<span className="sr-only"> {r.name}</span></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
