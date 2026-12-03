import { NextResponse, type NextRequest } from "next/server";
import { getManagerContext } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { parseHistoryFilters, queryEvents, TYPE_LABEL, whoLabel } from "@/lib/history";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
const MAX_ROWS = 10_000;

export async function GET(request: NextRequest) {
  const filters = parseHistoryFilters(Object.fromEntries(request.nextUrl.searchParams));
  const { supabase, facility } = await getManagerContext();
  const { rows, error } = await queryEvents(supabase, facility.id, facility.timezone, filters, MAX_ROWS);
  if (error) return new NextResponse("Could not export history.", { status: 500 });

  const csv = toCsv(
    [`When (${facility.timezone})`, "Item", "Code", "Event", "Staff member", "Recorded by", "Tablet", "Note"],
    rows.map((e) => [
      formatInTimeZone(e.created_at, facility.timezone), e.asset_name, e.short_code, TYPE_LABEL[e.type] ?? e.type,
      whoLabel(e), e.by_manager ? "Manager" : e.staff_name ? "Staff PIN" : "", e.kiosk_name ?? "", e.note ?? "",
    ]),
  );
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="assettap-history-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
