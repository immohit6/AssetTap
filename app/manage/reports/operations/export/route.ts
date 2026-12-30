import { NextResponse, type NextRequest } from "next/server";
import { getExportContext } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { loadOperations, operationsRows } from "@/lib/operations-report";
import { parseReportRange } from "@/lib/utilisation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { supabase, facility } = await getExportContext();
  const range = parseReportRange(Object.fromEntries(request.nextUrl.searchParams), facility.timezone);
  const { report, error } = await loadOperations(supabase, facility.id, range);
  // A plan without this report gets a plain answer, not a server error.
  if (error && (error as { hint?: string }).hint === "upgrade_required") {
    return new NextResponse("The operations report is not included in this facility's plan. Upgrade the plan to download it.", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (error || !report) return new NextResponse("Could not export the report.", { status: 500 });
  const csv = toCsv(["Section", "Measure", `Value (${range.from} to ${range.to}, ${facility.timezone})`], operationsRows(report));
  return new NextResponse("﻿" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="assettap-operations-${range.from}-to-${range.to}.csv"`, "Cache-Control": "no-store" },
  });
}
