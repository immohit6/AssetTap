import { StaffScreen } from "@/components/StaffScreen";
import { StaffBackLink, StaffHeading, StaffMessage } from "@/components/StaffPresentation";
import type { Metadata } from "next";
import { InspectionFlow } from "@/components/InspectionFlow";
import { inspectionPlansForAsset } from "@/lib/staff-api";
import { getAssetInfo } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inspection", robots: { index: false, follow: false } };

/** Staff inspection from the item's own QR label: opening the label ties the inspection to that item. It is not proof of physical attendance (a label can be photographed); review items and supervisor checks cover that. */
export default async function InspectPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await getAssetInfo(token).catch(() => ({ ok: false as const, message: "Something went wrong. Please try again." }));
  if (!info.ok || !info.asset_name) {
    return (
      <StaffScreen>
        <StaffMessage title="Label not valid"><p>{info.message}</p></StaffMessage>
      </StaffScreen>
    );
  }
  const plans = await inspectionPlansForAsset(token);
  return (
    <StaffScreen>
      <div className="mx-auto max-w-md px-4 py-8">
        <StaffHeading facility={info.facility_name ?? ""} title={`Inspect ${info.asset_name}`} icon="inspect" />
        <InspectionFlow token={token} assetName={info.asset_name} plans={plans} />
        <StaffBackLink href={`/a/${token}`}>Back to collect or return</StaffBackLink>
      </div>
    </StaffScreen>
  );
}
