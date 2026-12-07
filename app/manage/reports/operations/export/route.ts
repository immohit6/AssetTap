import { NextResponse, type NextRequest } from "next/server";
import { getManagerContext } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { loadOperations, operationsRows } from "@/lib/operations-report";
import { parseReportRange } from "@/lib/utilisation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { supabase, facility } = await getManagerContext();
  const range = parseReportRange(Object.fromEntries(request.nextUrl.searchParams), facility.timezone);
  const { report, error } = await loadOperations(supabase, facility.id, range);
  if (error || !report) return new NextResponse("Could not export the report.", { status: 500 });
  const csv = toCsv(["Section", "Measure", `Value (${range.from} to ${range.to}, ${facility.timezone})`], operationsRows(report));
  return new NextResponse("﻿" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="assettap-operations-${range.from}-to-${range.to}.csv"`, "Cache-Control": "no-store" },
  });
}
