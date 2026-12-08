import type { Metadata } from "next";
import { KioskFlow } from "@/components/KioskFlow";
import { StaffNotice, StaffPageFrame } from "@/components/StaffPageFrame";
import { currentKiosk } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shared tablet", robots: { index: false, follow: false } };

export default async function KioskPage() {
  const kiosk = await currentKiosk().catch(() => ({ ok: false as const, message: "Something went wrong. Please try again." }));
  if (!kiosk.ok || !kiosk.facility_name) {
    return (
      <StaffPageFrame context="Shared tablet">
        <StaffNotice title="This tablet isn’t set up">
          <p className="mt-3 leading-relaxed text-[#435a50]">{kiosk.message}</p>
        </StaffNotice>
      </StaffPageFrame>
    );
  }
  return (
    <StaffPageFrame context="Shared tablet">
      <KioskFlow facilityName={kiosk.facility_name} timezone={kiosk.timezone ?? "Australia/Melbourne"} />
    </StaffPageFrame>
  );
}
