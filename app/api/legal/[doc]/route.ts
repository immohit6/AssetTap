import { NextResponse } from "next/server";
import { getPublishedLegal } from "@/lib/company";

export const dynamic = "force-dynamic";
const HEADERS = { "X-Content-Type-Options": "nosniff" };

/** The published Terms or Privacy text as structured blocks (never HTML), for the website. 404 until the owner publishes one. */
export async function GET(_req: Request, ctx: { params: Promise<{ doc: string }> }) {
  const { doc } = await ctx.params;
  if (doc !== "terms" && doc !== "privacy") return NextResponse.json({ ok: false }, { status: 404, headers: { ...HEADERS, "Cache-Control": "public, s-maxage=300" } });
  const legal = await getPublishedLegal(doc);
  if (!legal) return NextResponse.json({ ok: false }, { status: 404, headers: { ...HEADERS, "Cache-Control": "public, max-age=0, s-maxage=60" } });
  return NextResponse.json({ ok: true, doc: legal.doc, version: legal.version, effective_from: legal.effective_from, blocks: legal.blocks },
    { headers: { ...HEADERS, "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=300" } });
}
