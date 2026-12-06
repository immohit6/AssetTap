import type { Metadata } from "next";
import Link from "next/link";
import { AssetImport } from "@/components/AssetImport";
import { Alert } from "@/components/ui";
import { getManagerContext } from "@/lib/auth";
import { MAX_ASSET_ROWS } from "@/lib/asset-import";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Import equipment" };

export default async function ImportAssetsPage() {
  const { can } = await getManagerContext();
  if (!can("manage_assets")) {
    return (
      <>
        <p className="mb-2"><Link className="underline" href="/manage/assets">← Equipment</Link></p>
        <h1 className="mb-2 text-2xl font-bold">Import equipment</h1>
        <Alert tone="info">Your role can view equipment but not add it. Ask an owner or administrator.</Alert>
      </>
    );
  }
  return (
    <>
      <p className="mb-2"><Link className="underline" href="/manage/assets">← Equipment</Link></p>
      <h1 className="mb-1 text-2xl font-bold">Import equipment from a spreadsheet</h1>
      <div className="mb-6 max-w-2xl space-y-2 text-slate-700">
        <p>Upload an Excel or CSV file with one row per item. The first row must have a column called <strong>Name</strong>; a <strong>Category</strong> column is optional. Up to {MAX_ASSET_ROWS} items at a time.</p>
        <ul className="list-disc pl-5 text-sm">
          <li>Each item gets its own QR label and code. Print them from the next screen.</li>
          <li>Uploading the same file again is safe: an item with the same name and category is skipped.</li>
          <li>A name can&apos;t start with = or @.</li>
        </ul>
        {/* a file download, not a page: a plain link is right */}
        <p><a className="underline" href="/manage/assets/import/template" download>Download a template (CSV)</a></p>
      </div>
      <AssetImport />
    </>
  );
}
