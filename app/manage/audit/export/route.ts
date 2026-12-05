import { NextResponse, type NextRequest } from "next/server";
import { AUDIT_LABEL, parseAuditFilters, queryAudit } from "@/lib/audit";
import { getManagerContext } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { formatInTimeZone } from "@/lib/time";

export const dynamic = "force-dynamic";
const MAX_ROWS = 10_000;

export async function GET(request: NextRequest) {
  const filters = parseAuditFilters(Object.fromEntries(request.nextUrl.searchParams));
  const { supabase, facility, can } = await getManagerContext();
  if (!can("view_audit")) return new NextResponse("You don't have access to the admin log.", { status: 403 });
  const { rows, error } = await queryAudit(supabase, facility.id, facility.timezone, filters, MAX_ROWS);
  if (error) return new NextResponse("Could not export the admin log.", { status: 500 });
  const csv = toCsv(
    [`When (${facility.timezone})`, "What", "Detail", "By"],
    rows.map((r) => [formatInTimeZone(r.created_at, facility.timezone), AUDIT_LABEL[r.action] ?? r.action, r.detail ?? "", r.actor_email ?? "Manager"]),
  );
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse("﻿" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="assettap-admin-log-${stamp}.csv"`, "Cache-Control": "no-store" },
  });
}
