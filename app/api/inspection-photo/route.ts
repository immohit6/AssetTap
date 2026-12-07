import { NextResponse, type NextRequest } from "next/server";
import { uploadEvidence } from "@/lib/evidence-storage";
import { MAX_PHOTO_BYTES } from "@/lib/evidence";

export const dynamic = "force-dynamic";

/** Staff add a photo to an open inspection. The one-time inspection token is the only credential: it names one inspection, expires, and allows five photos. */
export async function POST(request: NextRequest) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_PHOTO_BYTES + 4096) return NextResponse.json({ ok: false, message: "That photo is too large. Please take it again." }, { status: 413 });
  let form: FormData;
  try { form = await request.formData(); } catch { return NextResponse.json({ ok: false, message: "That photo could not be used. Please take it again." }, { status: 400 }); }
  const token = form.get("runToken"), file = form.get("photo"), dhash = form.get("dhash");
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token) || !(file instanceof File)) {
    return NextResponse.json({ ok: false, message: "That photo could not be used. Please take it again." }, { status: 400 });
  }
  const r = await uploadEvidence({ runToken: token, bytes: new Uint8Array(await file.arrayBuffer()), dhash: typeof dhash === "string" ? dhash : null });
  return NextResponse.json(r, { status: r.ok ? 200 : 422, headers: { "Cache-Control": "no-store" } });
}
