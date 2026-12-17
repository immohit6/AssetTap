import { NextResponse } from "next/server";
import { getPublicCompany } from "@/lib/company";

export const dynamic = "force-dynamic";

/**
 * Public company details for the website (footer, contact page). Only the fields the owner marked public, already formatted, as plain
 * text. No cookies, no CORS: the website reaches this through its own same-origin proxy. A change in the owner portal shows within about a minute.
 */
export async function GET() {
  const company = await getPublicCompany();
  if (!company) return NextResponse.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  return NextResponse.json({ ok: true, company }, { headers: { "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=300", "X-Content-Type-Options": "nosniff" } });
}
