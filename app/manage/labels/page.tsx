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
  const { supabase } = await getManagerContext();
  const ids = [sp.id ?? []].flat().filter((v) => uuidSchema.safeParse(v).success).slice(0, 200);

  let query = supabase.from("assets").select("id, name, short_code, qr_token, status").neq("status", "retired").order("name");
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
