import { NextResponse } from "next/server";
import { roleTemplateCsv } from "@/lib/staff-roles-import";

export const dynamic = "force-static";

export function GET() {
  return new NextResponse(roleTemplateCsv(), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="assettap-staff-roles-template.csv"' },
  });
}
