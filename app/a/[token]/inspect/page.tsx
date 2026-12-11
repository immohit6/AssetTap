import { StaffScreen } from "@/components/StaffScreen";
import type { Metadata } from "next";
import Link from "next/link";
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
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <h1 className="text-2xl font-bold">Label not valid</h1>
          <p className="mt-3 text-slate-700">{info.message}</p>
        </div>
      </StaffScreen>
    );
  }
  const plans = await inspectionPlansForAsset(token);
  return (
    <StaffScreen>
      <div className="mx-auto max-w-md px-4 py-8">
        <h1 className="text-2xl font-bold">Inspect {info.asset_name}</h1>
        <p className="text-slate-700">{info.facility_name}</p>
        <InspectionFlow token={token} assetName={info.asset_name} plans={plans} />
        <p className="mt-8 text-center"><Link className="underline" href={`/a/${token}`}>Back to collect or return</Link></p>
      </div>
    </StaffScreen>
  );
}
