import type { Metadata } from "next";
import Link from "next/link";
import QRCode from "qrcode";
import { PrintButton } from "@/components/PrintButton";
import { getManagerContext } from "@/lib/auth";
import { serverEnv } from "@/lib/env";
import { uuidSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "QR labels" };

export default async function Labels({ searchParams }: { searchParams: Promise<{ id?: string | string[]; all?: string }> }) {
  const sp = await searchParams;
  const { supabase, facility } = await getManagerContext();
  const ids = [sp.id ?? []].flat().filter((v) => uuidSchema.safeParse(v).success).slice(0, 200);

  let query = supabase.from("assets").select("id, name, short_code, qr_token, status").eq("facility_id", facility.id).neq("status", "retired").order("name").limit(2000);   // a sheet this big is already 650 pages: print in batches via the equipment list
  if (!sp.all) query = ids.length ? query.in("id", ids) : query.limit(0);
  const { data } = await query;
  const assets = data ?? [];

  const base = serverEnv().APP_URL;
  const labels = await Promise.all(assets.map(async (a) => ({
    ...a,
    svg: await QRCode.toString(`${base}/a/${a.qr_token}`, { type: "svg", margin: 1, errorCorrectionLevel: "M" }),
  })));

  return (
    <>
      <div className="no-print mb-4 space-y-2">
        <p><Link className="underline" href="/manage/assets">← All equipment</Link></p>
        <h1 className="text-2xl font-bold">QR labels</h1>
        {labels.length === 0
          ? <p className="card">No items selected. Go back and tick the items you want labels for.</p>
          : <><p className="text-slate-700">{labels.length} label{labels.length === 1 ? "" : "s"} on A4 (3 across). In the print dialog choose A4 and 100% scale. Stick labels on with clear tape so they survive cleaning.</p><PrintButton /></>}
        <details className="card max-w-2xl text-sm text-slate-700">
          <summary className="cursor-pointer font-medium">Using NFC stickers instead of (or as well as) QR codes</summary>
          <p className="mt-2">The address a QR label opens is the same address an NFC sticker can hold, so both work with no extra setup. To make an NFC sticker, open the item&apos;s label address on a phone you trust, then write that address to the sticker as a &quot;URL / website&quot; record using any free NFC writer app. Staff then tap the sticker instead of scanning. Anyone who can read a sticker can open the same page, so the sign-in (Employee ID and PIN) is what protects the equipment, exactly as with QR. If a label or sticker is lost or copied, create a new QR token for that item and the old address stops working at once.</p>
        </details>
      </div>
      <div className="label-sheet">
        {labels.map((l) => (
          <div key={l.id} className="label-cell">
            {/* SVG generated server-side from our own URL: not user markup */}
            <div aria-hidden dangerouslySetInnerHTML={{ __html: l.svg }} />
            <div className="min-w-0">
              <p className="break-words text-lg font-bold leading-tight">{l.name}</p>
              <p className="font-mono text-base">{l.short_code}</p>
              <p className="text-xs text-slate-600">Scan to collect or return</p>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
