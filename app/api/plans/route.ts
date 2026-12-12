import { NextResponse } from "next/server";
import { buildPublicCataloguePayload } from "@/lib/billing/public-catalogue-server";

export const dynamic = "force-dynamic";

/**
 * Public, read-only catalogue for the website. Prices are integer AUD cents, ex GST. No secrets, no tenant data.
 * `mode` says whether the Buy buttons may be shown: enquiry (no), test (staging only, label it clearly), live (only once approved).
 */
export async function GET() {
  const payload = await buildPublicCataloguePayload();
  if (!payload) {
    return NextResponse.json({ ok: false, mode: "enquiry", error: { code: "catalogue_unavailable", message: "Plans are not available right now." } }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json(payload, {
    // At most about ten seconds between a price being published and every visitor seeing it (see docs/CATALOGUE_CONTRACT.md). Never longer.
    headers: { "Cache-Control": "public, max-age=0, s-maxage=10, stale-while-revalidate=0" },
  });
}
