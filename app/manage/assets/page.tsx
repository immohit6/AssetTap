import type { Metadata } from "next";
import Link from "next/link";
import { AddAssetForm } from "@/components/ManageForms";
import { Flash } from "@/components/Flash";
import { StatusBadge } from "@/components/StatusBadge";
import { getManagerContext } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Assets" };

export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, can } = await getManagerContext();
  const { data } = await supabase.from("asset_board").select("id, name, category, short_code, display_status, status").order("name");
  const rows = data ?? [];
  return (
    <>
      <h1 className="mb-4 text-2xl font-bold">Assets</h1>
      <Flash ok={sp.ok} error={sp.error} />
      {can("manage_assets") && <AddAssetForm />}

      <form method="get" action="/manage/labels" className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold">Your equipment ({rows.length})</h2>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={rows.length === 0}>Print labels for ticked items</button>
            <Link className="btn btn-secondary" href="/manage/labels?all=1">Print all active</Link>
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="card text-slate-700">Nothing here yet. Add your first item above.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[34rem] text-left">
              <caption className="sr-only">All equipment</caption>
              <thead className="bg-slate-100 text-sm text-slate-700">
                <tr><th scope="col" className="p-3"><span className="sr-only">Select for label</span></th><th scope="col" className="p-3">Name</th><th scope="col" className="p-3">Category</th><th scope="col" className="p-3">Code</th><th scope="col" className="p-3">Status</th><th scope="col" className="p-3"><span className="sr-only">Edit</span></th></tr>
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
      </form>
    </>
  );
}
