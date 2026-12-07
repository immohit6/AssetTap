import { NextResponse, type NextRequest } from "next/server";
import { readEvidence } from "@/lib/evidence-storage";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

/** A manager views one evidence photo. The database checks they may view that facility; the file is streamed through this site, never linked from storage. */
export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const id = uuidSchema.safeParse((await ctx.params).id);
  if (!id.success) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data: path, error } = await supabase.rpc("inspection_evidence_get", { p_evidence: id.data });
  if (error || typeof path !== "string") return new NextResponse("Not found", { status: 404 });
  const bytes = await readEvidence(path);
  if (!bytes) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "Content-Disposition": "inline", "X-Robots-Tag": "noindex" } });
}
