import { NextResponse } from "next/server";
import { toCsv } from "@/lib/csv";

export const dynamic = "force-static";

export function GET() {
  const csv = toCsv(["Name", "Category"], [["Ward phone 1", "Phone"], ["Walkie-talkie A", "Radio"], ["Medication room key", "Key"]]);
  return new NextResponse("﻿" + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="assettap-equipment-template.csv"' },
  });
}
