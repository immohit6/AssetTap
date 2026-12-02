import { NextResponse } from "next/server";
import { toCsv } from "@/lib/csv";

export const dynamic = "force-static";

export function GET() {
  const csv = toCsv(["Employee ID", "Name"], [["1001", "Alex Demo"], ["1002", "Sam Sample"]]);
  return new NextResponse("﻿" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="assettap-staff-template.csv"' },
  });
}
