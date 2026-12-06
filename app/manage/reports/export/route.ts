import { NextResponse, type NextRequest } from "next/server";
import { getManagerContext } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { loadUtilisation, parseReportRange } from "@/lib/utilisation";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { supabase, facility } = await getManagerContext();
  const range = parseReportRange(Object.fromEntries(request.nextUrl.searchParams), facility.timezone);
  const { report, error } = await loadUtilisation(supabase, facility.id, range);
  if (error || !report) return new NextResponse("Could not export the report.", { status: 500 });
  const csv = toCsv(
    ["Item", "Category", "Collections", "Hours out", `Last collected (${facility.timezone})`, `Period ${range.from} to ${range.to}`],
    report.by_asset.map((r) => [r.name, r.category, r.collections, r.hours_out, r.last_collected_at ? formatInTimeZone(r.last_collected_at, facility.timezone) : "", ""]),
  );
  return new NextResponse("﻿" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="assettap-usage-${range.from}-to-${range.to}.csv"`, "Cache-Control": "no-store" },
  });
}
