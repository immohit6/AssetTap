import { NextResponse, type NextRequest } from "next/server";
import { getManagerContext } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { ORG_HEADERS, loadOrgOperations, orgRows } from "@/lib/operations-report";
import { parseReportRange } from "@/lib/utilisation";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { supabase, orgId, facility } = await getManagerContext();
  const range = parseReportRange(Object.fromEntries(request.nextUrl.searchParams), facility.timezone);
  const { rows, error } = await loadOrgOperations(supabase, orgId, range.from, range.to);
  if (error) return new NextResponse("Could not export the report.", { status: 403 });
  return new NextResponse("﻿" + toCsv(ORG_HEADERS, orgRows(rows)), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="assettap-all-facilities-${range.from}-to-${range.to}.csv"`, "Cache-Control": "no-store" },
  });
}
